import {randomUUID} from 'node:crypto'
import {refuse} from './error.mjs'
import {recordTypes} from './schema.mjs'
import {clean,find} from './items.mjs'
import {attach} from './files.mjs'
import {holds,ownerOf} from './runs.mjs'

// What people and workers write down. A record is never changed. A newer one replaces it and
// both stay readable.
export function addRecord(b,{type='memo',item,items=[],run,title='',body,replaces,files=[],key,extra}){
  if(!Object.hasOwn(recordTypes,type))refuse('bad_value','기록 유형은 '+Object.keys(recordTypes).join(', ')+' 중에서 고르세요.')
  const at=item!==undefined?find(b,item):undefined
  if(key){
    const old=b.db.value('SELECT number FROM records WHERE key=?',key)
    if(old)return {status:'already',number:old}
  }
  const prior=replaces!==undefined?b.db.get('SELECT * FROM records WHERE number=? OR id=?',Number(String(replaces).replace('#',''))||0,String(replaces))||refuse('not_found','바꿀 기록을 찾지 못했습니다.',{replaces}):undefined
  if(prior&&b.db.value('SELECT 1 FROM records WHERE replaces=?',prior.id))refuse('replaced','이미 다른 기록으로 바뀌었습니다. 최신 기록을 확인하세요.',{number:prior.number})
  const own=at&&ownerOf(b,at.id)
  const row={id:randomUUID(),number:b.db.number(),type,item_id:at?.id??null,run_id:run??(holds(own,b.actor)?own.id:null),title:clean(title,200,'제목',{line:true}),body:clean(body??'',60000,'내용',{empty:false}),author:b.actor.name,at:b.now,replaces:prior?.id??null,key:key??null,extra:JSON.stringify(extra||{})}
  b.db.insert('records',row)
  for(const x of new Set(items.map(i=>find(b,i).id)))if(x!==at?.id)b.db.run('INSERT OR IGNORE INTO record_items VALUES(?,?)',row.id,x)
  for(const f of files)attach(b,{purpose:'result',...f,record:row.id,...(at?{item:at.id}:{})})
  b.event('record',at?.id,(row.title||row.body).slice(0,200),{number:row.number,type,...(prior?{replaces:prior.number}:{})},undefined,row.run_id??undefined)
  return {status:'saved',number:row.number,id:row.id}
}
export function records(b,{type,item,text,current,limit=50,offset=0}){
  const where=['1'],args=[]
  if(type){where.push('r.type=?');args.push(type)}
  if(item!==undefined){const id=find(b,item).id;where.push('(r.item_id=? OR EXISTS(SELECT 1 FROM record_items x WHERE x.record_id=r.id AND x.item_id=?))');args.push(id,id)}
  if(text){where.push('(instr(lower(r.title),lower(?)) OR instr(lower(r.body),lower(?)))');args.push(text,text)}
  if(current)where.push('NOT EXISTS(SELECT 1 FROM records n WHERE n.replaces=r.id)')
  return b.db.all(`SELECT r.number,r.type,r.title,r.body,r.author,r.at,i.number item,p.number replaces,n.number replaced_by,r.extra FROM records r LEFT JOIN items i ON i.id=r.item_id
    LEFT JOIN records p ON p.id=r.replaces LEFT JOIN records n ON n.replaces=r.id WHERE ${where.join(' AND ')} ORDER BY r.at DESC,r.number DESC LIMIT ? OFFSET ?`,...args,page(limit),offset|0).map(r=>({...r,extra:JSON.parse(r.extra)}))
}
export const page=n=>Math.max(1,Math.min(500,n|0||50))
