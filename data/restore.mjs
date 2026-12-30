import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {Board,person} from '../core/board.mjs'
import {Database} from '../core/db.mjs'
import {refuse} from '../core/error.mjs'
import {move} from '../core/items.mjs'
import {list,show} from '../core/query.mjs'
import {tables,versions} from '../core/schema.mjs'
import {Settings} from '../core/settings.mjs'
import {createBackup,digest,entry,fileOf,inspect,live,onlyUser,pathFrom,put,readBackup,record,states} from './backup.mjs'

// A backup of this project by id, or any backup folder by path.
export function sourceOf(board,{id,file}){
  if(id!=null)return entry(board,id)
  if(typeof file!=='string'||!file)refuse('bad_value','백업 id나 백업 폴더 file을 적어 주세요.')
  let dir=pathFrom(board,file)
  if(fs.existsSync(dir)&&fs.statSync(dir).isFile())dir=path.dirname(dir)
  if(!fs.existsSync(path.join(dir,'manifest.json')))refuse('not_backup','작업판 백업 폴더가 아닙니다. manifest.json이 있는 폴더를 고르세요. 다른 프로젝트의 지금 자료는 그 프로젝트에서 backup.export로 내보내세요.',{folder:dir})
  return readBackup(dir)
}
const shape=sql=>JSON.stringify(sql.prepare(`SELECT name,sql FROM sqlite_master WHERE type='table' AND name IN (${tables.map(()=>'?').join(',')}) ORDER BY name`).all(...tables))
function expected(){
  const sql=new DatabaseSync(':memory:')
  try{for(const v of versions)sql.exec(v);return shape(sql)}finally{sql.close()}
}
// Opens a copy of the backup in a folder of its own, brought up to the format of today. The
// backup is never opened for writing.
export async function stage(x,fn){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workboard-')),place={root:dir,data:dir,file:path.join(dir,'board.sqlite'),attachments:path.join(dir,'attachments'),name:x.manifest?.project_name||path.basename(x.dir)}
  let db
  try{
    await fs.promises.copyFile(path.join(x.dir,'board.sqlite'),place.file)
    fs.chmodSync(place.file,0o600)
    db=new Database(place)
    if(shape(db.sql)!==expected())refuse('other_format','백업의 표 구조가 이 버전과 달라 복원할 수 없습니다.')
    return await fn(db,place)
  }finally{db?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}
}
// Puts the kept files in place before any row names them. Files that are already right stay.
export async function bringFiles(x,rows,folder){
  const listed=new Map(x.manifest.files.map(f=>[f.stored,f])),missing=[]
  fs.mkdirSync(folder,{recursive:true})
  for(const stored of new Set(rows.filter(a=>a.stored).map(a=>path.basename(a.stored)))){
    const f=listed.get(stored),to=path.join(folder,stored)
    if(!f?.hash||!/^[\w-][\w.-]*$/.test(stored)){missing.push(stored);continue}
    if(fs.existsSync(to)&&await digest(to)===f.hash)continue
    const from=fileOf(x,f)
    if(!fs.existsSync(from)||!await put(from,to,f.hash))missing.push(stored)
  }
  return missing
}

// Replaces every row inside one transaction of the database in use. Programs that have it open
// read the old state until the commit and the new one after it, and a program that dies half way
// leaves the old state. The file itself is never swapped, which Windows would not allow.
export function replaceRows(place,staged,{actor,revision,info}){
  const target=new Board(place)
  try{
    const db=target.open(true)
    db.sql.exec('PRAGMA foreign_keys=OFF')
    db.sql.prepare('ATTACH ? AS old').run(staged)
    return target.tx(actor,b=>{
      // Something was saved after the backup of the present state. It would be lost.
      if(db.revision()!==revision)return {status:'changed'}
      // Numbers of the history and of tasks go on from the highest, so nothing gets a number twice
      // and a screen that knows the last one still notices what comes next.
      const seq=t=>db.value(`SELECT coalesce(max(seq),0) FROM ${t}.sqlite_sequence WHERE name='events'`),number=t=>Number(db.value(`SELECT value FROM ${t}.meta WHERE key='sequence'`)||0)
      const last=Math.max(seq('main'),seq('old')),highest=Math.max(number('main'),number('old'))
      const triggers=db.all("SELECT name,sql FROM main.sqlite_master WHERE type='trigger'")
      for(const t of triggers)db.sql.exec(`DROP TRIGGER main."${t.name}"`)
      for(const t of tables)db.sql.exec('DELETE FROM main.'+t)
      for(const t of tables)db.sql.exec(`INSERT INTO main.${t} SELECT * FROM old.${t}`)
      db.sql.exec("DELETE FROM main.sqlite_sequence WHERE name='events'")
      db.run("INSERT INTO main.sqlite_sequence(name,seq) VALUES('events',?)",last)
      db.run("UPDATE main.meta SET value=? WHERE key='sequence'",String(highest))
      for(const t of triggers)db.sql.exec(t.sql)
      const stopped=settle(b)
      b.event('restored',undefined,info.text,{...info.data,...stopped})
      return {status:'restored',...stopped}
    })
  }finally{target.close()}
}
// What was going on back then is over. Nothing starts, and no old approval permits anything.
function settle(b){
  const why='백업에서 복원함. 실제 진행 상황을 확인하고 재개하세요'
  const runs=b.db.all('SELECT id,item_id FROM runs WHERE ended_at IS NULL')
  for(const r of runs)endLost(b,r)
  const items=b.db.all("SELECT * FROM items WHERE type='task' AND status='active'")
  for(const r of items)move(b,r,'held',why,{hold_reason:why,resume_on:'manual'},{on:'manual'})
  b.db.run('UPDATE items SET request=NULL,requested_at=NULL WHERE request IS NOT NULL')
  // Finished work has spent its approval to start and to finish. Opening it again asks anew.
  const approvals=b.db.all(`SELECT a.id,a.number,a.item_id,a.status FROM approvals a LEFT JOIN items i ON i.id=a.item_id WHERE a.status IN ('pending','held')
    OR a.status='approved' AND a.used_at IS NULL AND (a.point='action' OR i.finished_at IS NULL)`)
  for(const a of approvals){
    b.db.update('approvals',a.id,{status:'replaced'})
    b.event('approval.replaced',a.item_id,'백업에서 복원함',{number:a.number,was:a.status})
  }
  b.db.run("UPDATE occurrences SET status='skipped',note='백업에서 복원함' WHERE status='started' AND item_id IS NULL")
  const schedules=b.db.all('SELECT id,item_id,name FROM schedules WHERE enabled=1')
  for(const s of schedules){
    b.db.update('schedules',s.id,{enabled:0,next_at:null,updated_at:b.now})
    b.event('schedule.stopped',s.item_id,s.name,{schedule:s.id})
  }
  return {runs:runs.length,held:items.map(r=>r.number),approvals:approvals.length,schedules:schedules.length}
}
function endLost(b,r){
  b.db.update('runs',r.id,{status:'ended',ended_at:b.now,outcome:'lost',slot:null})
  b.event('run.ended',r.item_id,'백업에서 복원함',{outcome:'lost'},undefined,r.id)
}
// Waiting tasks may already have been done after the backup, so the dispatcher rests until the
// person has looked. Returns how to undo it.
function pause(board,project){
  const s=new Settings(()=>undefined,()=>project)
  if(!s.get('automatic')||s.get('paused'))return
  const own=s.look('paused').from==='pc-project'
  s.write('paused',true,{here:true})
  return ()=>s.write('paused',own?false:undefined,{here:true})
}

export async function restore(board,{id,file,confirm=false,partial=false},actor){
  onlyUser(actor,'백업 복원은')
  const x=sourceOf(board,{id,file}),check=await inspect(x,{full:true})
  record(x,check)
  if(check.state==='broken')refuse('broken_backup','복원할 수 없는 백업입니다. 지금 자료는 그대로입니다.',{problems:check.problems})
  const db=live(board),fresh=!db||db.revision()===0
  if(!fresh&&db.project()!==x.manifest.project)refuse('other_project','다른 프로젝트의 백업입니다. 필요한 작업만 backup.bring으로 가져오세요.')
  const about={backup:x.id,at:x.manifest.created_at,state:check.state,stateName:states[check.state],problems:check.problems,notes:check.notes}
  if(!confirm)return {status:'confirm',...about,counts:x.manifest.counts,after:fresh?0:db.value('SELECT count(*) FROM events WHERE id>?',x.manifest.revision),
    message:'지금 상태를 먼저 백업한 뒤 이 시점으로 되돌립니다. 이후의 변경은 현재 상태에서 빠집니다. 진행하려면 confirm을 켜세요.'}
  if(check.state==='partial'&&!partial)refuse('partial_backup','일부가 손상된 백업입니다. 남은 자료만 복원하려면 partial을 켜세요.',{problems:check.problems})
  return stage(x,async(old,place)=>{
    const missing=await bringFiles(x,old.all('SELECT stored FROM attachments WHERE stored IS NOT NULL'),board.place.attachments)
    const undo=pause(board,x.manifest.project)
    let done
    try{
      // Saved work between the backup and the lock starts this over. A busy board gets three tries.
      for(let i=0;i<3&&done?.status!=='restored';i++){
        const before=fresh?undefined:await createBackup(board,{kind:'before',name:'복원 전',keep:[x.id]},actor)
        done={...replaceRows(board.place,place.file,{actor,revision:before?.revision??0,info:{text:x.manifest.name||x.id,data:{backup:x.id,at:x.manifest.created_at,before:before?.id??null}}}),before:before?.id??null}
      }
      if(done.status!=='restored')refuse('busy','복원을 준비하는 동안 새 변경이 계속 저장되어 진행하지 않았습니다. 자동 배정을 잠시 멈추고 다시 시도하세요.')
    }catch(err){undo?.();throw err}
    return {...about,...done,missing,paused:!!undo,message:'복원했습니다. 진행 중이던 작업은 보류, 예약은 꺼짐, 쓰지 않은 승인은 무효로 바꿨습니다.'+(undo?' 자동 배정도 일시 중지했으니 시작 전인 작업을 확인한 뒤 다시 켜세요.':'')}
  })
}
// The same steps in a folder of its own, looked at with the ordinary reading operations.
export async function trial(board,{id,file},actor=person()){
  const x=sourceOf(board,{id,file}),check=await inspect(x,{full:true}),problems=check.problems.map(p=>p.text),began=Date.now()
  const result={status:'failed',backup:x.id,state:check.state,stateName:states[check.state]}
  if(check.state!=='broken')await stage(x,async(old,staged)=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'workboard-trial-')),data=path.join(root,'data'),place={root,data,file:path.join(data,'board.sqlite'),attachments:path.join(data,'attachments'),name:staged.name}
    const other=new Board(place)
    try{
      result.missing=await bringFiles(x,old.all('SELECT stored FROM attachments WHERE stored IS NOT NULL'),place.attachments)
      replaceRows(place,staged.file,{actor,revision:0,info:{text:'복원 시험',data:{backup:x.id}}})
      other.read(actor,b=>{
        const recent=list(b,{limit:20,sort:'recent'}),n=t=>b.db.value('SELECT count(*) FROM '+t)
        for(const i of recent.items)show(b,{item:i.number})
        for(const t of ['items','records','questions','approvals','attachments'])if(n(t)!==old.value('SELECT count(*) FROM '+t))problems.push('건수가 다릅니다: '+t)
        if(b.db.get('PRAGMA foreign_key_check'))problems.push('기록 사이의 연결이 끊겨 있습니다.')
        Object.assign(result,{items:recent.total,records:n('records'),files:n('attachments')})
      })
      if(!problems.length)result.status='passed'
    }catch(err){problems.push(err.message)}finally{other.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5})}
  }).catch(err=>{result.status='failed';problems.push(err.message)})
  record(x,{...check,...(result.status==='passed'?{trial_at:Date.now()}:{})})
  return {...result,problems,ms:Date.now()-began}
}
