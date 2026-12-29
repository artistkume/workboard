import fs from 'node:fs'
import path from 'node:path'
import {person} from '../core/board.mjs'
import {pathOf} from '../core/files.mjs'
import {home,readJson} from '../core/place.mjs'
import {modeOf} from '../core/query.mjs'
import {blockers} from '../core/rules.mjs'
import {table} from '../core/settings.mjs'
import {digest,listBackups,rowCount} from './backup.mjs'

// Looks at everything once, because somebody asked. It says what is wrong, what it touches and
// what can be done, and changes nothing.
export async function diagnose(board,{deep=false}={},actor=person()){
  const timing={...board.timing},problems=[],say=(area,level,text,fix,more={})=>problems.push({area,level,text,fix,...more})
  const done=more=>({status:problems.some(p=>p.level==='error')?'error':problems.some(p=>p.level==='warn')?'warn':'ok',deep,problems,...more})
  settingFiles(say)
  let db
  try{db=board.open()}catch(err){
    say('database','error','DB를 열지 못했습니다. '+err.message,err.details?'안내에 따라 작업판을 업데이트하거나 자료를 옮기세요.':'board.sqlite와 -wal, -shm 파일을 다른 곳으로 옮긴 뒤 backup.restore로 복원하세요.',{file:board.place.file})
    return done({backups:backups(board,say)})
  }
  if(!db)return done({database:null,backups:backups(board,say)})
  const size=f=>fs.existsSync(f)?fs.statSync(f).size:0
  const {files,...found}=board.read(actor,b=>({integrity:integrity(b,deep,say),history:history(b,say),settings:projectSettings(b,say),assign:assign(b,say),files:b.db.all('SELECT a.*,i.number item FROM attachments a LEFT JOIN items i ON i.id=a.item_id')}))
  const lost=await attachments({place:board.place},files,deep,say)
  if(timing.errors)say('performance','warn','저장 오류 '+timing.errors+'건이 있었습니다.','같은 오류가 반복되면 diagnose를 deep으로 실행하세요.')
  if(timing.slow>=3)say('performance','warn','0.5초 넘게 걸린 조회나 저장이 '+timing.slow+'번 있었습니다.',timing.waited>timing.longest?'다른 프로그램이 DB를 오래 잡고 있는지 확인하세요.':'저장 장치 상태와 백신 검사 대상을 확인하세요.')
  return done({database:{file:board.place.file,size:size(board.place.file),wal:size(board.place.file+'-wal'),integrity:found.integrity,revision:db.revision()},attachments:lost,assign:found.assign,
    performance:timing.calls?{calls:timing.calls,slow:timing.slow,errors:timing.errors,waitedMs:Math.round(timing.waited),longestMs:Math.round(timing.longest)}:null,backups:backups(board,say)})
}
const numbers=rows=>rows.slice(0,50).map(r=>r.number)
function integrity(b,deep,say){
  let sound
  try{sound=rowCount(b.db.sql,deep?'PRAGMA integrity_check(20)':'PRAGMA quick_check(20)')}catch(err){sound=err.message}
  if(sound!=='ok')say('database','error','DB 파일이 손상되었습니다. '+sound,'파일을 지우지 말고 정상 백업에서 복원하세요.')
  const broken=b.db.all('PRAGMA foreign_key_check')
  if(broken.length)say('database','error','없는 기록을 가리키는 연결이 '+broken.length+'개 있습니다. 표: '+[...new Set(broken.map(r=>r.table))].join(', '),'backup.compare로 백업에 남은 원본을 찾아 복구하세요.')
  const circle=circles(b)
  if(circle.length)say('links','error','서로를 기다리는 선행 관계가 있습니다.','link의 remove로 관계 하나를 푸세요.',{items:circle})
  const dead=b.db.all("SELECT DISTINCT i.number FROM links l JOIN items i ON i.id=l.from_id JOIN items n ON n.id=l.to_id WHERE l.kind='needs' AND n.status='canceled' AND i.status NOT IN ('done','canceled') ORDER BY 1")
  if(dead.length)say('links','warn','취소된 작업을 기다리는 작업이 '+dead.length+'개 있습니다.','선행 관계를 풀거나 다른 작업으로 바꾸세요.',{items:numbers(dead)})
  return sound==='ok'&&!broken.length?'ok':'damaged'
}
// Follows needs and group membership the way starting a task does.
function circles(b){
  const next=new Map(),names=new Map(),state=new Map(),found=[]
  const to=(a,z)=>next.set(a,[...(next.get(a)||[]),z])
  for(const l of b.db.all("SELECT l.from_id,l.to_id FROM links l JOIN items i ON i.id=l.from_id WHERE l.kind='needs' AND i.status NOT IN ('done','canceled')"))to(l.from_id,l.to_id)
  for(const i of b.db.all("SELECT id,number,group_id FROM items WHERE status NOT IN ('done','canceled')")){names.set(i.id,i.number);if(i.group_id)to(i.id,i.group_id)}
  for(const start of next.keys()){
    if(state.has(start))continue
    const trail=[[start,0]]
    state.set(start,1)
    while(trail.length){
      const top=trail.at(-1),z=(next.get(top[0])||[])[top[1]++]
      if(z===undefined){state.set(top[0],2);trail.pop()}
      else if(state.get(z)===1)found.push(...trail.slice(trail.findIndex(t=>t[0]===z)).map(t=>names.get(t[0])))
      else if(!state.has(z)){state.set(z,1);trail.push([z,0])}
    }
  }
  return [...new Set(found)].filter(Boolean)
}
function history(b,say){
  const none=b.db.all('SELECT number FROM items i WHERE NOT EXISTS(SELECT 1 FROM events e WHERE e.item_id=i.id) ORDER BY number')
  if(none.length)say('history','warn','이력이 하나도 없는 작업이 '+none.length+'개 있습니다.','backup.compare로 백업에 이력이 남아 있는지 확인하세요.',{items:numbers(none)})
  const off=b.db.all("SELECT i.number FROM items i JOIN (SELECT item_id,max(id) id FROM events WHERE kind='status' GROUP BY item_id) l ON l.item_id=i.id JOIN events e ON e.id=l.id WHERE json_extract(e.data,'$.to')<>i.status ORDER BY 1")
  if(off.length)say('history','warn','지금 상태와 마지막 이력이 다른 작업이 '+off.length+'개 있습니다.','작업판 밖에서 DB를 고쳤는지 확인하세요.',{items:numbers(off)})
  return {none:none.length,off:off.length}
}
function projectSettings(b,say){
  for(const {key,value} of b.db.all('SELECT key,value FROM settings'))
    if(table[key]?.scope!=='project')say('settings','warn','이 버전에 없는 프로젝트 설정입니다: '+key,'쓰지 않는 값입니다. 그대로 두어도 됩니다.',{key})
    else if(!table[key].ok(JSON.parse(value)))say('settings','error',table[key].label+' 설정 값이 올바르지 않습니다.',table[key].help,{key})
}
function settingFiles(say){
  for(const scope of ['pc','personal']){
    const file=path.join(home(),scope+'.json')
    let all
    try{all=readJson(file)}catch(err){say('settings','error',file+'을 읽을 수 없습니다. '+err.message,'JSON 형식을 고치거나 파일을 다른 곳으로 옮기세요.',{file});continue}
    for(const [at,part] of [['공통',all.common],...Object.entries(all.projects||{})])for(const [key,value] of Object.entries(part||{})){
      if(table[key]?.scope!==scope)say('settings','warn','이 버전에 없는 설정입니다: '+key+' ('+at+')','쓰지 않는 값입니다.',{key,file})
      else if(!table[key].ok(value))say('settings','error',table[key].label+' 설정 값이 올바르지 않습니다. ('+at+')',table[key].help,{key,file})
      else if(key==='executors')for(const [role,x] of Object.entries(value))for(const f of x.folders||[])if(!fs.existsSync(f))say('settings','warn',role+' 역할의 작업 폴더가 없습니다: '+f,'폴더를 만들거나 executors 설정을 고치세요.',{key,file})
    }
  }
}
async function attachments(b,rows,deep,say){
  const lost=[],hurt=[],away=[],seen=new Map()
  for(const a of rows){
    const file=pathOf(b,a)
    if(!file||a.removed_at&&!a.stored)continue
    if(!fs.existsSync(file)){(a.stored?lost:away).push(a);continue}
    if(!deep||!a.stored||!a.hash)continue
    if(!seen.has(file))seen.set(file,await digest(file).catch(()=>null))
    if(seen.get(file)!==a.hash)hurt.push(a)
  }
  const items=l=>[...new Set(l.map(a=>a.item).filter(Boolean))].slice(0,50),names=l=>l.slice(0,50).map(a=>({attachment:a.id,title:a.title||a.location,item:a.item}))
  if(lost.length)say('attachments','error','보관한 자료 '+lost.length+'개가 없습니다.','backup.compare로 확인한 뒤 backup.recover에서 files를 골라 복구하세요.',{items:items(lost),files:names(lost)})
  if(hurt.length)say('attachments','error','보관한 자료 '+hurt.length+'개의 내용이 처음과 다릅니다.','손상된 파일을 다른 곳으로 옮긴 뒤 backup.recover에서 files를 골라 복구하세요.',{items:items(hurt),files:names(hurt)})
  if(away.length)say('attachments','info','연결한 원본 '+away.length+'개를 찾지 못했습니다.','파일을 옮겼다면 relink로 새 위치를 연결하세요.',{items:items(away),files:names(away)})
  return {total:rows.length,lost:lost.length,damaged:hurt.length,away:away.length}
}
function assign(b,say){
  const s=b.settings,automatic=s.get('automatic'),executors=s.get('executors'),reasons=new Map(),roles=new Map()
  const role=k=>roles.get(k)||roles.set(k,{role:k,waiting:0,ready:0,running:0}).get(k)
  for(const r of b.db.all("SELECT role,count(*) n FROM runs WHERE status IN ('starting','running') GROUP BY role"))role(r.role).running=r.n
  const rows=b.db.all("SELECT * FROM items WHERE type='task' AND status IN ('waiting','held') ORDER BY number")
  for(const r of rows){
    const auto=modeOf(b,r)==='auto',stops=blockers(b,r,{auto}).map(x=>({kind:x.kind,text:x.kind==='needs'?'선행 작업':x.kind==='question'?'답변':x.kind==='approval'?'착수 승인':x.kind==='held'?'보류. '+x.text:x.text}))
    if(auto){
      if(!automatic)stops.push({kind:'automatic',text:'이 PC에서 자동 배정이 꺼져 있음'})
      else if(s.get('paused'))stops.push({kind:'paused',text:'자동 배정 일시 중지'})
      if(r.role&&automatic&&!executors[r.role])stops.push({kind:'executor',text:'역할 '+r.role+'의 실행 방법이 없음'})
      role(r.role).waiting++
      if(!stops.length)role(r.role).ready++
    }
    for(const x of stops){
      const g=reasons.get(x.kind+x.text)||reasons.set(x.kind+x.text,{...x,count:0,items:[]}).get(x.kind+x.text)
      g.count++
      if(g.items.length<20)g.items.push(r.number)
    }
  }
  const all=[...reasons.values()].sort((a,z)=>z.count-a.count),fix={role:'작업에 역할을 정하세요.',executor:'PC 설정 executors에 이 역할의 실행 방법을 정하세요.'}
  for(const g of all)if(automatic&&fix[g.kind])say('assign','warn',g.text+': '+g.count+'개',fix[g.kind],{items:g.items})
  return {automatic,paused:s.get('paused'),open:rows.length,reasons:all,roles:[...roles.values()]}
}
function backups(board,say){
  let all
  try{all=listBackups(board)}catch(err){say('backup','warn','백업 폴더를 읽지 못했습니다. '+err.message,'설정 backupFolder를 확인하세요.');return null}
  const bad=all.backups.filter(x=>['partial','broken'].includes(x.state))
  if(!all.backups.length)say('backup','info','백업이 없습니다.','backup.create로 만들거나 정기 백업을 예약하세요.')
  if(bad.length)say('backup','warn','손상된 백업이 '+bad.length+'개 있습니다.','backup.verify로 영향받는 자료를 확인하세요.',{backups:bad.map(x=>x.id)})
  return {folder:all.folder,count:all.backups.length,damaged:bad.length,last:all.backups.find(x=>!bad.includes(x))?.at??null}
}
