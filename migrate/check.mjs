import fs from 'node:fs'
import path from 'node:path'
import {hashFile} from './files.mjs'
import {sha} from './source.mjs'

// Compares the new database with what was read, straight from the 3.x fields and not through the
// conversion, so a mistake there is found here. What people changed since is left out.
export const clean=db=>({integrity:db.pragma('quick_check'),references:db.all('PRAGMA foreign_key_check').length})
const count=(db,q,...a)=>db.value('SELECT count(*) FROM '+q,...a)
export function check(raw,db,place){
  const bad=[],{state,tasks}=raw,expect=(name,want,got)=>{if(want!==got)bad.push(name+': 원본 '+want+' / 새 작업판 '+got)}
  const {integrity,references}=clean(db),since=JSON.parse(db.value("SELECT value FROM meta WHERE key='migrated'")||'{}').lastEvent
  if(!since)return ['이전한 작업판이 아닙니다.']
  if(integrity!=='ok')bad.push('DB 무결성 검사 실패: '+integrity)
  if(references)bad.push('끊어진 참조 '+references+'개')

  const changed=new Set(db.all('SELECT DISTINCT item_id FROM events WHERE id>? AND item_id IS NOT NULL',since).map(x=>x.item_id))
  const items=new Map(db.all("SELECT * FROM items WHERE type='task'").map(x=>[x.id,x])),inDoc=new Set((raw.todos||[]).map(t=>t.title))
  const history=new Map(),needs=new Set(db.all("SELECT from_id||' '||to_id x FROM links WHERE kind='needs'").map(x=>x.x))
  for(const e of db.all("SELECT item_id,at,text,json_extract(data,'$.was') kind,json_extract(data,'$.version') version FROM events WHERE id<=? AND json_extract(data,'$.was') IS NOT NULL ORDER BY id",since)){
    if(!history.has(e.item_id))history.set(e.item_id,[])
    history.get(e.item_id).push([e.version,e.at,e.kind,e.text])
  }
  const ids=new Set(tasks.map(r=>r.id))
  for(const r of tasks){
    const x=items.get(r.id),n='#'+r.number+' '
    if(!x){bad.push(n+'작업이 없음');continue}
    expect(n+'번호',r.number,x.number)
    expect(n+'이력',sha(JSON.stringify(r.events.map(e=>[e.version,e.at,e.kind,e.detail||'']))),sha(JSON.stringify(history.get(r.id)||[])))
    if(changed.has(r.id))continue
    if(!inDoc.has(x.title)&&!x.title.startsWith(r.title.replace(/\s+/g,' ').trim().slice(0,200)))bad.push(n+'제목이 다름')
    if(r.definition?.body&&r.definition.body!==r.title&&!x.body.includes(r.definition.body))bad.push(n+'본문이 빠짐')
    if(['done','canceled'].includes(r.status))expect(n+'상태',r.status,x.status)
    else if(x.status==='active'||r.status==='working'&&x.status!=='held'&&!(raw.todos&&x.status==='done'))bad.push(n+'확인하지 않은 작업이 '+x.status+' 상태임')
    for(const id of r.depends)if(ids.has(id)&&id!==r.id&&!needs.has(r.id+' '+id))bad.push(n+'선행 관계가 빠짐')
  }
  const runs=tasks.reduce((n,r)=>n+(r.attempts||[]).length+r.links.filter(l=>l.kind==='worker'&&!(r.attempts||[]).some(a=>a.chat===l.ref)).length,0)
  expect('실행 기록',runs,db.all("SELECT item_id FROM runs WHERE id LIKE 'legacy-run-%'").filter(x=>ids.has(x.item_id)).length)
  expect('끝나지 않은 실행',0,count(db,"runs WHERE id LIKE 'legacy-run-%' AND ended_at IS NULL"))
  expect('오너 발언',raw.words.length,count(db,"records WHERE key LIKE 'legacy:word-%'"))
  expect('결정',(state.decisions?.list||[]).length,count(db,"records WHERE key LIKE 'legacy:decision-%'"))
  expect('과제',(state.plan?.goals||[]).length+(state.plan?.parents||[]).length,count(db,"items WHERE id LIKE 'legacy-group-%'"))
  expect('질문',new Set([...state.items.filter(x=>x.type==='ask'),...(state.leadReviews||[])].map(x=>x.id)).size,count(db,"questions WHERE id LIKE 'legacy-question-%'"))
  expect('쓸 수 있는 이전 승인',0,count(db,"approvals WHERE id LIKE 'legacy-%' AND status<>'replaced'"))
  const top=db.value('SELECT max(n) FROM (SELECT max(number) n FROM items UNION ALL SELECT max(number) FROM records UNION ALL SELECT max(number) FROM questions UNION ALL SELECT max(number) FROM approvals)')||0
  if(Number(db.value("SELECT value FROM meta WHERE key='sequence'"))<top)bad.push('다음 번호가 이미 쓴 번호보다 작음')
  for(const a of db.all('SELECT DISTINCT stored,hash FROM attachments WHERE stored IS NOT NULL')){
    const file=path.join(place.attachments,a.stored)
    if(!fs.existsSync(file))bad.push('자료 사본이 없음: '+a.stored)
    else if(hashFile(file)!==a.hash)bad.push('자료 사본의 내용이 다름: '+a.stored)
  }
  return bad
}
