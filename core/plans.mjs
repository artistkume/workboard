import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {BoardError,refuse} from './error.mjs'
import {add,clean,fields,find,moment,request,templateData} from './items.mjs'
import {withdraw} from './asking.mjs'
import {byHand,ownerOf} from './runs.mjs'
import {closed,dropped,elsewhere,once} from './rules.mjs'

// The default values a template or a schedule keeps, held to what a task accepts.
function checkBody(b,data,more){
  if(!data||typeof data!=='object'||Array.isArray(data))refuse('bad_value','작업의 기본값을 JSON 객체로 적어 주세요.')
  for(const [k,v] of Object.entries(data))if(['tags','needs'].includes(k)){if(!Array.isArray(v))refuse('bad_value',k+'는 목록입니다.',{field:k})}
    else if(!more?.includes(k)){
      if(!Object.hasOwn(fields,k))refuse('bad_field','쓸 수 없는 항목입니다: '+k,{field:k})
      fields[k](v,b)
    }
}
// Everything a repeated task will have to be approved for, wherever it is written.
function asked(b,data){
  const base=data.template?templateData(b,data.template):{},group=data.group??base.group
  return once([...(base.approvals||[]),...(data.approvals||[]),...(group?JSON.parse(find(b,group,'group').approvals):[])])
}
const keepAsked=(b,before,after)=>{if(b.actor.kind!=='user'&&dropped(before,after).length)refuse('not_allowed','승인 조건은 사용자만 줄일 수 있습니다.')}

export function saveTemplate(b,{name,data,remove}){
  const n=clean(name??'',60,'템플릿 이름',{line:true,empty:false})
  const old=b.db.get('SELECT * FROM templates WHERE name=?',n)
  if(!remove)checkBody(b,data)
  if(old)keepAsked(b,asked(b,JSON.parse(old.data)),remove?[]:asked(b,data))
  if(remove){
    if(old){b.db.run('DELETE FROM templates WHERE id=?',old.id);b.event('template.removed',undefined,n)}
    return {status:'removed'}
  }
  b.db.run('INSERT INTO templates VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at',old?.id||randomUUID(),n,JSON.stringify(data),b.now)
  b.event('template.saved',undefined,n)
  return {status:'saved',name:n}
}
export const templates=b=>b.db.all('SELECT id,name,data,updated_at FROM templates ORDER BY name').map(t=>({...t,data:JSON.parse(t.data)}))

// The role of this PC a scheduled command runs as, or a refusal. The command itself is written only
// in the settings of the PC, and nothing that waits for a person or needs a folder of its own goes this way.
export function commandRole(b,role){
  const x=role&&Object.hasOwn(b.settings.get('executors'),role)?b.settings.get('executors')[role]:undefined
  if(b.settings.get('approvals').some(a=>a.point==='start'))refuse('needs_approval','모든 작업에 시작 승인이 필요한 프로젝트입니다. 승인을 받을 수 있게 작업을 만드는 예약을 쓰세요.')
  if(x?.use!=='script')refuse('bad_value','이 PC에서 스크립트로 실행하도록 정한 역할을 골라 주세요.',{field:'template'})
  if(['new','fixed'].includes(x.folder))refuse('bad_value','작업 폴더를 따로 쓰는 역할은 작업을 만드는 예약으로 실행하세요.',{field:'template'})
  return x
}
const MIN=60000,at=v=>typeof v==='string'||Number.isFinite(v)?moment(v):NaN
export function checkRule(r){
  const keys=Object.keys(r||{}),clock=t=>typeof t==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t)
  const good=r&&typeof r==='object'&&(keys.length===1&&'at' in r&&Number.isFinite(at(r.at))||
    'every' in r&&keys.every(k=>['every','from'].includes(k))&&Number.isInteger(r.every)&&r.every>=5&&r.every<=525600&&(r.from===undefined||Number.isFinite(at(r.from)))||
    clock(r.time)&&keys.every(k=>['time','days','date'].includes(k))&&!(r.days&&r.date)&&(r.days===undefined||Array.isArray(r.days)&&r.days.length&&r.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6))&&(r.date===undefined||Number.isInteger(r.date)&&r.date>=1&&r.date<=31))
  if(!good)refuse('bad_value','예약 시각은 {"at":"2026-01-31T09:00"}, {"every":분}, {"time":"09:00","days":[1,2,3]}, {"time":"09:00","date":1} 중 하나입니다. days는 일요일이 0입니다.')
  return r
}
// The first time after a moment, in the clock of this PC. A month without that date is passed over.
export function nextTime(r,after){
  if(r.at!==undefined){const t=at(r.at);return t>after?t:null}
  if(r.every){
    const from=r.from!==undefined?at(r.from):0,step=r.every*MIN
    return after<from?from:from+(Math.floor((after-from)/step)+1)*step
  }
  const [h,m]=r.time.split(':').map(Number),d=new Date(after)
  for(let i=0;i<800;i++){
    const t=new Date(d.getFullYear(),d.getMonth(),d.getDate()+i,h,m)
    if(+t>after&&(!r.days||r.days.includes(t.getDay()))&&(!r.date||t.getDate()===r.date))return +t
  }
  return null
}
export function saveSchedule(b,{id,name,job,template,item,rule,missed,enabled,host}){
  const old=id?b.db.get('SELECT * FROM schedules WHERE id=?',id)||refuse('not_found','예약을 찾지 못했습니다.'):undefined
  const next=rule?checkRule(rule):old?JSON.parse(old.rule):refuse('empty','예약 시각을 rule에 적어 주세요.')
  const kind=job??old?.job??'task',command=kind==='command',given=template??(old?JSON.parse(old.template):{})
  const body=command?{role:given.role}:given,late=missed??old?.missed??'latest',where=host===undefined?old?.host??null:host
  if(!['task','backup','verify','command'].includes(kind))refuse('bad_value','job은 task, backup, verify, command 중 하나입니다.')
  if(missed!==undefined&&!['skip','latest','all','ask'].includes(missed))refuse('bad_value','missed는 skip, latest, all, ask 중 하나입니다.')
  if(command&&!['skip','latest'].includes(late))refuse('bad_value','명령 실행의 놓친 회차는 skip이나 latest로 정합니다.',{field:'missed'})
  const on=command?null:item===undefined?old?.item_id??null:item===null?null:find(b,item,'task').id
  if(kind==='task'&&!on){
    checkBody(b,body,['template'])
    const needs=asked(b,body)
    if(old?.job==='task'&&!old.item_id)keepAsked(b,asked(b,JSON.parse(old.template)),needs)
    if(!body.title&&!body.template)refuse('empty','예약으로 만들 작업의 제목을 template.title에 적어 주세요.')
  }
  if(command){
    checkBody(b,body)
    if(!where||where===os.hostname())commandRole(b,body.role)
    if(old?.job==='task'&&!old.item_id)keepAsked(b,asked(b,JSON.parse(old.template)),[])
  }
  const row={name:clean(name??old?.name??body.title??body.role??'예약',120,'예약 이름',{line:true,empty:false}),job:kind,item_id:on,template:JSON.stringify(body),rule:JSON.stringify(next),missed:late,enabled:+(enabled??old?.enabled??1),host:where,updated_at:b.now}
  // Turning one on again starts from now. What passed while it was off was not missed.
  row.next_at=row.enabled?(old?.enabled&&old.rule===row.rule?old.next_at:nextTime(next,b.now)):null
  if(row.enabled&&row.next_at===null)refuse('past','이미 지난 시각입니다. 앞으로의 시각을 적어 주세요.',{field:'rule'})
  if(old)b.db.update('schedules',old.id,row)
  else b.db.insert('schedules',{id:id=randomUUID(),...row,created_by:b.actor.name,created_at:b.now})
  // What was open belongs to what it did before.
  if(command&&old&&old.job!=='command')b.db.run("UPDATE occurrences SET status='skipped' WHERE schedule_id=? AND (status='ask' OR status='started' AND item_id IS NULL)",id)
  b.event(old?'schedule.changed':'schedule.added',on,row.name,{schedule:id,enabled:!!row.enabled})
  return {status:'saved',id,next_at:row.next_at}
}
// The task it made or points at stays.
export function dropSchedule(b,{id}){
  const s=b.db.get('SELECT * FROM schedules WHERE id=?',id??null)||refuse('not_found','예약을 찾지 못했습니다.')
  b.db.update('schedules',s.id,{enabled:0,next_at:null,updated_at:b.now})
  b.event('schedule.stopped',s.item_id,s.name,{schedule:s.id})
  return {status:'stopped'}
}
function begin(b,s,due,after){
  if(!b.db.run("INSERT OR IGNORE INTO occurrences(schedule_id,due_at,status,at) VALUES(?,?,'started',?)",s.id,due,b.now).changes&&
     !b.db.run("UPDATE occurrences SET status='started',at=? WHERE schedule_id=? AND due_at=? AND status='ask'",b.now,s.id,due).changes)return
  if(s.job==='command'){
    const role=JSON.parse(s.template).role
    if(b.db.get("SELECT 1 x FROM occurrences WHERE schedule_id=? AND due_at<>? AND status='started' AND item_id IS NULL",s.id,due))return void jobDone(b,{schedule:s.id,due_at:due,later:true,note:'앞 회차가 아직 실행 중'})
    try{
      const executor=commandRole(b,role)
      // Known before it starts, so that it counts as running for its whole time even if its process is never written down.
      b.db.run('UPDATE occurrences SET detail=? WHERE schedule_id=? AND due_at=?',JSON.stringify({timeout:executor.timeout||60}),s.id,due)
      return {schedule:s.id,due_at:due,job:s.job,name:s.name,executor}
    }catch(err){
      if(!(err instanceof BoardError))throw err
      return void jobDone(b,{schedule:s.id,due_at:due,ok:false,note:err.message})
    }
  }
  if(s.job!=='task')return {schedule:s.id,due_at:due,job:s.job}
  // One that cannot start does not stop the others, and what it met is kept.
  const key='schedule:'+s.id
  try{const job=b.db.part(()=>beginTask(b,s,due,after));withdraw(b,{key});return job}catch(err){
    if(!(err instanceof BoardError)||err.code==='busy')throw err
    b.db.run("UPDATE occurrences SET status='failed',note=? WHERE schedule_id=? AND due_at=?",err.message,s.id,due)
    b.event('schedule.result',s.item_id,s.name,{schedule:s.id,ok:false,reason:err.message})
    b.ask({kind:'problem',title:'예약 "'+s.name+'"을 실행하지 못했습니다.',body:err.message,key})
  }
}
function beginTask(b,s,due,after){
  let number
  if(s.item_id){
    const r=b.db.get('SELECT * FROM items WHERE id=?',s.item_id)
    number=r.number
    // One whose worker may or may not have run is for the person to look at, not for the clock.
    const own=ownerOf(b,r.id),taken=byHand(own),unsure=own&&!own.session&&!taken
    if(closed(r)||r.status==='active'||taken||unsure){
      b.db.run("UPDATE occurrences SET status='skipped',item_id=?,note=? WHERE schedule_id=? AND due_at=?",r.id,closed(r)?'이미 끝난 작업':unsure?'앞선 실행의 결과를 확인하지 못함':r.status==='active'?'이미 진행 중':'이미 맡은 담당이 있음',s.id,due)
      b.event('schedule.skipped',r.id,s.name,{schedule:s.id,due_at:due})
      return
    }
    if(elsewhere(b,r))refuse('other_mode','다른 프로그램이 실행하는 작업입니다.')
    // Start approvals, prerequisites and answers still hold it when its time comes.
    request(b,r.id,'next')
    if(r.status==='held')b.db.update('items',r.id,{resume_on:'ready',resume_at:null})
  }else{
    const {needs=[],...body}=JSON.parse(s.template)
    number=add(b,{...(templateData(b,body.template).mode?{}:{mode:'auto'}),...body,needs:[...needs,...(after?[after]:[])],extra:{...body.extra,schedule:s.id,due_at:due}}).number
  }
  b.db.run('UPDATE occurrences SET item_id=(SELECT id FROM items WHERE number=?) WHERE schedule_id=? AND due_at=?',number,s.id,due)
  b.event('schedule.ran',s.item_id||b.db.value('SELECT id FROM items WHERE number=?',number),s.name,{schedule:s.id,due_at:due})
  return {schedule:s.id,due_at:due,job:'task',item:number}
}
const GRACE=2*MIN
// Starts what is due. Each occurrence is one row, so whoever comes second finds it taken. What
// was missed while nothing ran follows the choice made for that schedule. A long list of missed
// ones is taken in parts: the next time stays in the past until all are done.
const PART=200
export function due(b,{host=null}={}){
  const jobs=[]
  for(const s of b.db.all('SELECT * FROM schedules WHERE enabled=1 AND next_at<=? AND (host IS NULL OR host IS ?) ORDER BY next_at',b.now,host)){
    const rule=JSON.parse(s.rule),each=['all','ask'].includes(s.missed),times=[]
    let at=s.next_at,count=0
    for(;at!==null&&at<=b.now&&!(each&&times.length===PART);at=nextTime(rule,at)){
      times.push(at);count++
      // Of those nobody will run, the most recent are enough to show.
      if(!each&&times.length>PART)times.shift()
    }
    const fresh=times.length&&b.now-times.at(-1)<=GRACE?[times.pop()]:[]
    const run=s.missed==='all'?times:s.missed==='latest'&&!fresh.length?times.slice(-1):[]
    for(const t of times)if(!run.includes(t))b.db.run('INSERT OR IGNORE INTO occurrences(schedule_id,due_at,status,at,note) VALUES(?,?,?,?,?)',s.id,t,s.missed==='ask'?'ask':'skipped',b.now,'실행 환경이 꺼져 있던 회차')
    const over=count-run.length-fresh.length
    if(over)b.event(s.missed==='ask'?'schedule.missed':'schedule.skipped',s.item_id,s.name,{schedule:s.id,count:over})
    let last=run.length&&s.missed==='all'&&!s.item_id?b.db.value("SELECT i.number FROM occurrences o JOIN items i ON i.id=o.item_id WHERE o.schedule_id=? AND i.status NOT IN ('done','canceled') ORDER BY o.due_at DESC LIMIT 1",s.id):undefined
    for(const t of [...run,...fresh]){const j=begin(b,s,t,last);if(j){jobs.push(j);if(!s.item_id)last=j.item}}
    b.db.update('schedules',s.id,{next_at:at,...(at===null?{enabled:0}:{})})
  }
  return jobs
}
export function settleMissed(b,{id,due_at,run}){
  const s=b.db.get('SELECT * FROM schedules WHERE id=?',id??null)||refuse('not_found','예약을 찾지 못했습니다.')
  if(b.actor.kind!=='user')refuse('not_allowed','놓친 예약의 실행 여부는 사용자가 정합니다.')
  const rows=b.db.all("SELECT due_at FROM occurrences WHERE schedule_id=? AND status='ask' AND (? IS NULL OR due_at=?) ORDER BY due_at",s.id,due_at??null,due_at??null),jobs=[]
  let last
  for(const r of rows){
    if(!run){b.db.run("UPDATE occurrences SET status='skipped',at=? WHERE schedule_id=? AND due_at=?",b.now,s.id,r.due_at);continue}
    const j=begin(b,s,r.due_at,last)
    if(j){jobs.push(j);if(!s.item_id)last=j.item}
  }
  b.event('schedule.settled',s.item_id,s.name,{schedule:s.id,run:!!run,count:rows.length})
  return {status:'saved',jobs}
}
// How many rounds of a command are kept. One that runs every few minutes would fill the board.
const KEEP=100
// The result of a round that made no task. A failure is one question until a later round goes well.
// later: it did nothing this time, which is neither.
export function jobDone(b,{schedule,due_at,ok,later=false,note=''}){
  const s=b.db.get('SELECT * FROM schedules WHERE id=?',schedule),status=later?'skipped':ok?'done':'failed'
  // A board restored meanwhile does not know this round.
  if(!s||!b.db.run('UPDATE occurrences SET status=?,note=?,ended_at=? WHERE schedule_id=? AND due_at=?',status,String(note).slice(0,500),b.now,schedule,due_at).changes)return
  // The round tells what it was. Its schedule may have been given something else to do meanwhile.
  const command=s.job==='command'||b.db.value("SELECT json_extract(detail,'$.timeout') FROM occurrences WHERE schedule_id=? AND due_at=?",schedule,due_at)!=null,near=(way,order)=>b.db.value(`SELECT status FROM occurrences WHERE schedule_id=? AND due_at${way}? AND status IN ('done','failed') ORDER BY due_at ${order} LIMIT 1`,schedule,due_at)
  const before=near('<','DESC'),newer=near('>','ASC')
  // The last one that ran stays, however many were passed over since.
  if(command)b.db.run("DELETE FROM occurrences WHERE schedule_id=?1 AND status IN ('done','failed','skipped') AND item_id IS NULL AND due_at<=(SELECT due_at FROM occurrences WHERE schedule_id=?1 ORDER BY due_at DESC LIMIT 1 OFFSET ?2) AND due_at IS NOT (SELECT max(due_at) FROM occurrences WHERE schedule_id=?1 AND status IN ('done','failed'))",schedule,KEEP)
  if(later)return
  // The history is kept for ever, so of a command only a change of the outcome goes there.
  if(!command||status!==before)b.event('schedule.result',undefined,s.name,{schedule,ok:!!ok})
  // Backups run one after another, so the one that just ended is the latest word, however old its time.
  if(command&&newer)return
  const key='schedule:'+schedule
  if(ok)withdraw(b,{key})
  else b.ask({kind:'problem',title:command?'예약 "'+s.name+'"의 명령이 실패했습니다.':(s.job==='backup'?'백업':'백업 검증')+'에 실패했습니다.',body:note,key})
}
export function roundStarted(b,{schedule,due_at,detail}){
  b.db.run("UPDATE occurrences SET detail=?,at=? WHERE schedule_id=? AND due_at=? AND status='started'",JSON.stringify(detail),b.now,schedule,due_at)
}
// Rounds of a backup or a check without a result. A command that was running when its schedule became one of these is not.
export const openBackups=(b,host)=>b.db.all("SELECT o.schedule_id schedule,o.due_at,o.at,s.job,o.detail FROM schedules s JOIN occurrences o ON o.schedule_id=s.id WHERE s.job IN ('backup','verify') AND (s.host IS NULL OR s.host=?) AND o.status='started' AND o.item_id IS NULL AND json_extract(o.detail,'$.timeout') IS NULL ORDER BY o.due_at",host).map(o=>({...o,detail:JSON.parse(o.detail)}))
export const openCommands=b=>b.db.all("SELECT o.schedule_id schedule,o.due_at,o.at,o.detail FROM schedules s JOIN occurrences o ON o.schedule_id=s.id WHERE s.job='command' AND o.status='started' AND o.item_id IS NULL").map(o=>({...o,detail:JSON.parse(o.detail)}))
// It ended without a word. Whether it did its work is not known. A result may have come just now.
export function commandLost(b,o){
  if(b.db.value('SELECT status FROM occurrences WHERE schedule_id=? AND due_at=?',o.schedule,o.due_at)==='started')jobDone(b,{...o,ok:false,note:'명령이 결과를 남기지 않고 끝났습니다. 실제로 처리됐는지 확인하세요.'})
}
// Changes when a round of a command begins or ends, which the history does not tell.
export const lastRound=b=>b.db.value("SELECT max(coalesce(o.ended_at,o.at)) FROM schedules s JOIN occurrences o ON o.schedule_id=s.id WHERE s.job='command'")
// When the next thing happens by the clock alone, so that one timer is enough.
// A moment that has passed is not told again, or whoever waits for a free place would be woken for
// ever. The last seconds still count, since one may have passed while the caller was at work.
export const nextMoment=(b,{host=os.hostname()}={})=>b.db.value(`SELECT min(t) FROM (SELECT min(next_at) t FROM schedules WHERE enabled=1 AND (next_at>?1 OR ?2) AND (host IS NULL OR host=?3)
  UNION ALL SELECT min(resume_at) FROM items WHERE status='held' AND resume_on='time' AND resume_at>?1
  UNION ALL SELECT min(due_at) FROM items WHERE due_at>?1 AND status NOT IN ('done','canceled'))`,b.now-2000,+b.settings.get('automatic'),host)
