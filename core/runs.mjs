import {randomUUID} from 'node:crypto'
import {refuse} from './error.mjs'
import {samePath} from './place.mjs'
import {blockers,closed,needed} from './rules.mjs'
import {find,move,clean,resume} from './items.mjs'

// A run is one worker holding one task. Holding a task and taking a place to work are separate:
// a worker that waits keeps the task and gives the place back. The database allows one open run
// for a task and one run for a place, so two programs can never both get either.
export const ownerOf=(b,id)=>b.db.get('SELECT * FROM runs WHERE item_id=? AND ended_at IS NULL',id)
export const runOf=(b,id)=>b.db.get('SELECT * FROM runs WHERE id=?',id)||refuse('not_found','실행 기록을 찾지 못했습니다.',{run:id})
// The one who took it, by the session of a chat or by name. An outside program may have given
// another name for what runs it.
export const holds=(own,a)=>!!own&&(a.kind==='ai'&&!!a.id&&own.session===a.id||own.executor===a.name||JSON.parse(own.detail).by===a.name)
// Taken by a person, a chat they opened or an outside program. Only they go on with it, so nobody
// else is started while they hold it.
export const byHand=own=>!!own&&!['auto','now'].includes(own.origin)
// Whether the caller holds this run. A worker may speak before its launch was confirmed, or after
// the confirmation was lost. The run without a session is then its own, unless the board has
// heard from this chat before the run began: such a chat was not opened for it.
export function mine(b,own){
  const a=b.actor
  if(!own||holds(own,a))return !!own
  if(a.kind!=='ai'||!a.id||own.session!==null||own.executor==='script'||byHand(own))return false
  if(b.db.get('SELECT 1 x FROM events WHERE actor=? AND id<(SELECT min(id) FROM events WHERE run_id=?) LIMIT 1',a.name,own.id))return false
  b.db.update('runs',own.id,{session:a.id,...(own.status==='starting'?{status:'running'}:{})})
  b.event('run.attached',own.item_id,'',{session:a.id},undefined,own.id)
  b.db.run("UPDATE questions SET status='withdrawn' WHERE key=? AND status='open'",'launch:'+own.item_id)
  own.session=a.id
  return true
}
const working="status IN ('starting','running')"
export const busy=(b,role,host)=>role===undefined?b.db.value(`SELECT count(*) FROM runs WHERE ${working} AND host=? AND origin IN ('auto','now')`,host):
  b.db.value(`SELECT count(*) FROM runs WHERE ${working} AND host=? AND role=? AND origin IN ('auto','now')`,host,role)

// A folder of a place is used by one worker at a time.
const folderBusy=(b,folder,host)=>!!folder&&b.db.all(`SELECT folder FROM runs WHERE ${working} AND host IS ? AND folder IS NOT NULL AND origin IN ('auto','now') AND json_extract(detail,'$.alone')=1`,host??null).some(x=>samePath(x.folder,folder))
export function claim(b,{item,executor,session,model,effort,role,slot,folder,host,origin='manual',reason,detail={}}){
  const r=find(b,item,'task')
  const own=ownerOf(b,r.id)
  if(own)return {status:own.session&&own.session===session?'already':'taken',number:r.number,run:own.id,owner:own.session||own.executor}
  if(!['waiting','held'].includes(r.status))return {status:'closed',number:r.number}
  const stops=blockers(b,r)
  if(stops.length)return {status:'blocked',number:r.number,blockers:stops}
  if(slot!=null&&b.db.get('SELECT 1 x FROM runs WHERE host=? AND role=? AND slot=?',host,role,slot))return {status:'full',number:r.number}
  if(folderBusy(b,folder,host))return {status:'folder_busy',number:r.number}
  const id=randomUUID()
  b.db.insert('runs',{id,item_id:r.id,status:origin==='auto'||origin==='now'?'starting':'running',executor,session:session??null,model:model??null,effort:effort??null,role:role??r.role,slot:slot??null,folder:folder??null,host:host??null,origin,reason:reason??null,started_at:b.now,detail:JSON.stringify(detail)})
  b.event('run.started',r.id,reason||'',{executor,model:model??null,effort:effort??null,origin},undefined,id)
  move(b,r,'active','',{started_at:r.started_at||b.now})
  return {status:'claimed',number:r.number,run:id}
}
// A person, a chat or an outside program takes a task by itself.
export function start(b,{item,executor}){
  const r=find(b,item,'task')
  const own=ownerOf(b,r.id),me=b.actor
  if(holds(own,me))return r.status==='held'?resume(b,{item:r.id}):{status:'already',number:r.number,run:own.id}
  if(!own&&!closed(r))needed(b,r,'start')
  return claim(b,{item:r.id,executor:executor?clean(executor,80,'실행 주체',{line:true}):me.name,session:me.kind==='ai'?me.id:undefined,origin:me.kind==='external'?'external':'manual',detail:{by:me.name}})
}
// The session is known only after it opened. An answer that never came is settled by looking.
export function attached(b,{run,session,folder,detail}){
  const r=runOf(b,run)
  // It opened after the task was taken from it. The session is still known as the one of this run.
  if(r.ended_at){if(session&&!r.session)b.db.update('runs',r.id,{session});return {status:'ended'}}
  b.db.update('runs',r.id,{status:r.status==='starting'?'running':r.status,...(session?{session}:{}),...(folder?{folder}:{}),...(detail?{detail:JSON.stringify({...JSON.parse(r.detail),...detail})}:{})})
  b.event('run.attached',r.item_id,'',{session:session??null},undefined,r.id)
  return {status:'running'}
}
export function note(b,run,detail){
  const r=runOf(b,run)
  b.db.update('runs',r.id,{detail:JSON.stringify({...JSON.parse(r.detail),...detail})})
}
// Ends one run without a result. The task goes back to be taken again, or waits for the person.
// One that was already waiting for something goes on waiting for it.
export function endRun(b,{run,outcome,reason,hold}){
  const r=runOf(b,run)
  if(r.ended_at)return {status:'already'}
  b.db.update('runs',r.id,{status:'ended',ended_at:b.now,outcome,slot:null})
  b.event('run.ended',r.item_id,reason||'',{outcome},undefined,r.id)
  const item=b.db.get('SELECT * FROM items WHERE id=?',r.item_id)
  if(item.status==='active'||hold&&!closed(item))move(b,item,hold?'held':'waiting',reason||'',hold?{hold_reason:reason,resume_on:hold,request:null}:{request:item.request,requested_at:item.requested_at})
  return {status:'ended'}
}
// The worker keeps the task and gives back its place, for example until its limit resets.
export function pauseRun(b,{run,reason,until,on=until?'time':'manual'}){
  const r=runOf(b,run),item=b.db.get('SELECT * FROM items WHERE id=?',r.item_id)
  if(r.ended_at||item.status!=='active')return {status:'already'}
  b.db.update('runs',r.id,{status:'waiting',slot:null})
  b.event('run.waiting',r.item_id,reason,{until:until??null},undefined,r.id)
  move(b,item,'held',reason,{hold_reason:reason,resume_on:on,resume_at:until??null},{on})
  return {status:'held'}
}
// Takes a place again for a worker that waited. Refused while somebody works in its folder.
export function wakeRun(b,{run,slot,host}){
  const r=runOf(b,run),item=b.db.get('SELECT * FROM items WHERE id=?',r.item_id)
  if(r.ended_at||r.status!=='waiting'||item.status!=='held')return {status:'already'}
  const stops=blockers(b,item)
  if(stops.length)return {status:'blocked',blockers:stops}
  if(slot!=null&&b.db.get('SELECT 1 x FROM runs WHERE host=? AND role=? AND slot=?',host,r.role,slot))return {status:'full'}
  if(folderBusy(b,r.folder,host))return {status:'folder_busy'}
  b.db.update('runs',r.id,{status:'running',slot:slot??null})
  b.event('run.resumed',r.item_id,'',{},undefined,r.id)
  move(b,item,'active','재개')
  return {status:'running'}
}
// Counts how often this worker was asked to go on, in a row, without anything new from it.
export function nudged(b,{run,reset}){
  const r=runOf(b,run)
  b.db.update('runs',r.id,{nudges:reset?0:r.nudges+1})
  if(!reset)b.event('run.nudged',r.item_id,'',{count:r.nudges+1},undefined,r.id)
  return reset?0:r.nudges+1
}
