import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {setTimeout as sleep} from 'node:timers/promises'
import {BoardError,refuse} from '../core/error.mjs'
import {home,readJson,samePath,writeFile} from '../core/place.mjs'
import {APPLICATION,VERSION} from '../core/schema.mjs'
import {Settings,table} from '../core/settings.mjs'
import {clean} from '../core/items.mjs'
import {person} from '../core/board.mjs'

// Backups of one project live in <backup folder>/<project id>/. Each point in time is a folder
// with a whole copy of the database and the list of files it needs. The files themselves are in
// objects/, named by their hash and shared by every backup of the project.
const FORMAT='rkard-workboard-backup'
export const states={basic:'기본 검사 통과',full:'전체 검증 통과',partial:'일부 손상',broken:'복원 불가'}
const kinds={manual:'직접 만든 백업',regular:'정기 백업',before:'중요 변경 전 백업'}
const guide=path.join(import.meta.dirname,'../docs/data-format.md')
const hashName=/^[0-9a-f]{64}$/,storedName=/^[\w-][\w.-]{0,200}$/
// A relative path means the folder the caller stands in, as it does for the core.
export const pathFrom=(board,p)=>path.resolve(board.place.from||board.place.root,p)
export const onlyUser=(actor,what)=>actor.kind==='user'||refuse('not_allowed',what+' 사용자만 할 수 있습니다.')
export const rowCount=(sql,q)=>Object.values(sql.prepare(q).get())[0]

export async function digest(file){
  const h=createHash('sha256')
  for await(const part of fs.createReadStream(file,{highWaterMark:1<<20}))h.update(part)
  return h.digest('hex')
}
const sizeOf=file=>{try{return fs.statSync(file).size}catch{return null}}
// VACUUM INTO and a copy return before the disk has the bytes. A backup counts only after it does.
function flush(file){const fd=fs.openSync(file,'r+');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}}
// A virus scanner may hold a new file for a moment on Windows.
async function rename(from,to){
  for(let i=0;;i++)try{return fs.renameSync(from,to)}catch(err){
    if(!['EPERM','EBUSY','EACCES'].includes(err.code)||i>20)throw err
    await sleep(50)
  }
}
// Copies next to the target, checks what arrived, then gives it its name. False when the content
// is not what the hash says, and the target stays as it was.
export async function put(from,to,hash){
  const tmp=to+'.tmp-'+randomUUID().slice(0,8)
  try{
    await fs.promises.copyFile(from,tmp)
    fs.chmodSync(tmp,0o600)
    if(await digest(tmp)!==hash)return false
    flush(tmp)
    await rename(tmp,to)
    return true
  }finally{fs.rmSync(tmp,{force:true})}
}

// The database as it is now, or undefined when there is none yet.
export function live(board){
  try{return board.open()}catch(err){
    if(err instanceof BoardError)throw err
    refuse('damaged_board','지금 DB를 읽을 수 없습니다. board.sqlite, board.sqlite-wal과 board.sqlite-shm을 지우지 말고 다른 곳으로 옮긴 뒤 백업에서 복원하세요.',{file:board.place.file,cause:err.message})
  }
}
// The folder of this project's backups. When its database is lost, the backups say which
// folder they came from.
export function folderOf(board){
  let db
  try{db=board.open()}catch{}
  const settings=db?board.settings:new Settings(()=>undefined,()=>board.place.root)
  const base=settings.get('backupFolder')||path.join(home(),'backups')
  if(db)return path.join(base,db.project())
  const found=!fs.existsSync(base)?[]:fs.readdirSync(base,{withFileTypes:true}).filter(d=>d.isDirectory()).map(d=>path.join(base,d.name))
    .map(folder=>({folder,at:Math.max(0,...entries(folder).filter(x=>x.manifest?.root&&samePath(x.manifest.root,board.place.root)).map(x=>x.manifest.created_at))})).filter(x=>x.at)
  return found.sort((a,b)=>b.at-a.at)[0]?.folder
}
export function readBackup(dir){
  const id=path.basename(dir)
  try{
    const manifest=readJson(path.join(dir,'manifest.json')),check=readJson(path.join(dir,'check.json'))
    if(manifest.format!==FORMAT||!Array.isArray(manifest.files)||!Number.isFinite(manifest.created_at)||!manifest.counts||!manifest.database)throw Error('format')
    return {id,dir,manifest,check:states[check.state]?check:{state:'basic',at:manifest.created_at,problems:[]}}
  }catch{return {id,dir,check:{state:'broken',at:null,problems:[{what:'manifest',text:'manifest.json을 읽을 수 없습니다.'}]}}}
}
export const entries=folder=>!folder||!fs.existsSync(folder)?[]:fs.readdirSync(folder,{withFileTypes:true}).filter(d=>d.isDirectory()&&d.name!=='objects'&&!d.name.startsWith('.'))
  .map(d=>readBackup(path.join(folder,d.name))).sort((a,b)=>(a.manifest?.created_at||0)-(b.manifest?.created_at||0)||(a.id<b.id?-1:1))
export const entry=(board,id)=>entries(folderOf(board)).find(x=>x.id===id)||refuse('not_found','백업을 찾지 못했습니다.',{backup:id??null})
export const fileOf=(x,f)=>x.manifest.standalone?path.join(x.dir,'attachments',f.stored):path.join(x.dir,'../objects',f.hash)
const damaged=x=>['partial','broken'].includes(x.check.state)

// One writer at a time for the shared files. The lock is a SQLite lock, so a program that dies
// gives it back by itself and what it left half made is cleared by the next one.
async function locked(folder,fn){
  let lock
  try{
    fs.mkdirSync(path.join(folder,'objects'),{recursive:true})
    lock=new DatabaseSync(path.join(folder,'lock.sqlite'))
  }catch(err){refuse('backup_folder','백업 폴더에 쓸 수 없습니다. 설정 backupFolder를 확인하세요.',{folder,cause:err.message})}
  try{
    for(const until=Date.now()+60000;;)try{lock.exec('BEGIN EXCLUSIVE');break}catch(err){
      if(!/locked|busy/i.test(err.message))throw err
      if(Date.now()>until)refuse('busy','다른 백업이 진행 중입니다. 잠시 뒤 다시 시도하세요.')
      await sleep(100)
    }
    for(const n of fs.readdirSync(folder))if(n.startsWith('.tmp-'))fs.rmSync(path.join(folder,n),{recursive:true,force:true})
    return await fn()
  }finally{lock.close()}
}

// Writes a complete backup into dir. copyDb puts the database there, sourceOf finds a kept file,
// and keep stores it and returns where.
async function write(dir,{copyDb,sourceOf,target,bad=new Set(),info}){
  const file=path.join(dir,'board.sqlite')
  await copyDb(file)
  flush(file)
  const sql=new DatabaseSync(file,{readOnly:true})
  let manifest
  try{
    const files=[]
    for(const a of sql.prepare('SELECT stored,max(hash) hash FROM attachments WHERE stored IS NOT NULL GROUP BY stored ORDER BY stored').all()){
      const stored=path.basename(a.stored),from=sourceOf(stored,a.hash),there=sizeOf(from)
      const hash=hashName.test(a.hash||'')?a.hash:there===null?null:await digest(from)
      if(!storedName.test(stored)||!hash){files.push({stored,hash,size:null,missing:true});continue}
      const to=target({stored,hash}),had=sizeOf(to)
      // A file that is already shared is not read again, unless a check found it damaged.
      const same=had!==null&&!bad.has(hash)&&(there===null||there===had)
      if(same||there!==null&&await put(from,to,hash))files.push({stored,hash,size:sizeOf(to)})
      else files.push({stored,hash,size:there,missing:true})
    }
    const settings=Object.fromEntries(sql.prepare('SELECT key,value FROM settings ORDER BY key').all().map(r=>[r.key,JSON.parse(r.value)]))
    const n=q=>rowCount(sql,'SELECT count(*) FROM '+q)
    manifest={format:FORMAT,version:1,...info,project:rowCount(sql,"SELECT value FROM meta WHERE key='project'"),revision:rowCount(sql,'SELECT coalesce(max(id),0) FROM events'),schema:rowCount(sql,'PRAGMA user_version'),
      counts:{tasks:n("items WHERE type='task'"),groups:n("items WHERE type='group'"),records:n('records'),events:n('events')},
      database:{size:sizeOf(file),hash:await digest(file)},files}
    writeFile(path.join(dir,'settings.json'),JSON.stringify(settings,null,2)+'\n')
  }finally{sql.close()}
  if(fs.existsSync(guide))fs.copyFileSync(guide,path.join(dir,'README.md'))
  writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
  flush(path.join(dir,'manifest.json'))
  return manifest
}
const missing=m=>m.files.filter(f=>f.missing).map(f=>f.stored)
const changed=(db,revision)=>!!db.value("SELECT 1 FROM events WHERE id>? AND kind NOT IN ('schedule.result','schedule.skipped','schedule.missed') LIMIT 1",revision)
const stamp=(t=new Date())=>[t.getFullYear(),t.getMonth()+1,t.getDate(),'-',t.getHours(),t.getMinutes(),t.getSeconds()].map(x=>typeof x==='number'?String(x).padStart(2,'0'):x).join('')

// keep names backups that this change still needs, so that making room never takes them.
export async function createBackup(board,{kind='manual',name='',keep=[]}={},actor=person()){
  if(!Object.hasOwn(kinds,kind))refuse('bad_value','kind는 manual, regular, before 중 하나입니다.')
  const title=clean(name??'',200,'백업 이름',{line:true}),db=live(board)||refuse('no_board','아직 이 프로젝트에 기록이 없습니다.')
  const folder=folderOf(board)
  try{return await locked(folder,async()=>{
    const all=entries(folder)
    if(kind==='regular'){
      // What a schedule writes down about its own rounds is no change, or every backup would
      // cause the next one.
      const last=all.filter(x=>x.manifest?.kind==='regular'&&!damaged(x)).at(-1)
      if(last&&!changed(db,last.manifest.revision))return {status:'unchanged',id:last.id,at:last.manifest.created_at}
    }
    const id=stamp()+'-'+kind+'-'+randomUUID().slice(0,8),tmp=path.join(folder,'.tmp-'+id),dir=path.join(folder,id)
    fs.mkdirSync(tmp)
    try{
      const made=await write(tmp,{copyDb:file=>db.sql.prepare('VACUUM INTO ?').run(file),sourceOf:s=>path.join(board.place.attachments,s),target:f=>path.join(folder,'objects',f.hash),
        bad:new Set(all.flatMap(x=>x.check.problems||[]).map(p=>p.hash).filter(Boolean)),
        info:{id,kind,name:title,project_name:board.place.name,root:board.place.root,created_at:Date.now(),created_by:actor.name}})
      const check=await inspect({dir:tmp,manifest:made})
      if(check.state!=='basic')refuse('backup_failed','만든 백업이 검사를 통과하지 못해 등록하지 않았습니다. 기존 백업은 그대로입니다.',{problems:check.problems})
      record({dir:tmp},check)
      await rename(tmp,dir)
      const lost=missing(made)
      return {status:'saved',id,kind,name:title,at:made.created_at,folder:dir,revision:made.revision,counts:made.counts,...(lost.length?{missing:lost}:{}),...await retire(board,folder,kind,[id,...keep])}
    }finally{fs.rmSync(tmp,{recursive:true,force:true})}
  })}catch(err){
    if(err instanceof BoardError)throw err
    refuse('backup_failed','백업하지 못했습니다. 기존 백업은 그대로입니다. '+err.message,{cause:err.message})
  }
}
// Runs only after the new backup is registered. Damaged backups and those made by hand stay.
async function retire(board,folder,kind,keep){
  const limit=board.settings.get('backup')[kind]
  if(!limit)return {}
  try{
    const old=entries(folder).filter(x=>x.manifest?.kind===kind&&!damaged(x)).slice(0,-limit).filter(x=>!keep.includes(x.id))
    for(const x of old)await drop(folder,x)
    if(old.length)sweep(folder)
    return old.length?{removed:old.map(x=>x.id)}:{}
  }catch(err){return {warning:'새 백업은 저장했지만 오래된 백업을 정리하지 못했습니다. '+err.message}}
}
async function drop(folder,x){
  const gone=path.join(folder,'.tmp-gone-'+x.id)
  await rename(x.dir,gone)
  fs.rmSync(gone,{recursive:true,force:true})
}
// A file goes only when no backup that is left names it. One backup that cannot be read could
// name any of them, so then nothing goes.
function sweep(folder){
  const left=entries(folder)
  if(left.some(x=>!x.manifest))return
  const used=new Set(left.flatMap(x=>x.manifest.files.map(f=>f.hash))),objects=path.join(folder,'objects')
  for(const n of fs.readdirSync(objects))if(!used.has(n))fs.rmSync(path.join(objects,n),{force:true})
}
export async function removeBackup(board,{id},actor){
  onlyUser(actor,'백업 삭제는')
  const x=entry(board,id),folder=folderOf(board)
  await locked(folder,async()=>{await drop(folder,x);sweep(folder)})
  return {status:'removed',id}
}

const shown=x=>({id:x.id,kind:x.manifest?.kind??null,kindName:kinds[x.manifest?.kind]||'알 수 없음',name:x.manifest?.name||'',at:x.manifest?.created_at??null,by:x.manifest?.created_by??null,size:x.manifest?.database.size??null,
  files:x.manifest?.files.length??0,filesSize:x.manifest?.files.reduce((n,f)=>n+(f.size||0),0)??0,missing:x.manifest?missing(x.manifest):[],counts:x.manifest?.counts??null,revision:x.manifest?.revision??null,
  state:x.check.state,stateName:states[x.check.state],checked_at:x.check.at,full_at:x.check.full_at??null,trial_at:x.check.trial_at??null,problems:x.check.problems||[]})
export function listBackups(board){
  const folder=folderOf(board)
  return {folder:folder||null,backups:entries(folder).map(shown).reverse()}
}

// What a copy of the database has to hold. A copy that is opened read only is never changed.
function inspectDb(file,manifest,full){
  let sql
  const broken=text=>({broken:text})
  try{
    sql=new DatabaseSync(file,{readOnly:true})
    sql.exec('PRAGMA trusted_schema=OFF')
    const one=q=>rowCount(sql,q)
    if(one('PRAGMA application_id')!==APPLICATION)return broken('작업판 DB가 아닙니다.')
    if(one('PRAGMA user_version')>VERSION)return broken('더 새로운 작업판이 만든 백업입니다. 작업판을 업데이트하면 복원할 수 있습니다.')
    const sound=one(full?'PRAGMA integrity_check(5)':'PRAGMA quick_check(5)')
    if(sound!=='ok')return broken('DB 파일이 손상되었습니다. '+sound)
    if(sql.prepare('PRAGMA foreign_key_check').get())return broken('기록 사이의 연결이 끊겨 있습니다.')
    if(one("SELECT value FROM meta WHERE key='project'")!==manifest.project)return broken('프로젝트 정보가 목록과 다릅니다.')
    if(one("SELECT count(*) FROM meta WHERE key='sequence'")!==1)return broken('번호 정보가 없습니다.')
    if(one('SELECT count(*) FROM items')!==manifest.counts.tasks+manifest.counts.groups)return broken('작업 수가 목록과 다릅니다.')
    const problems=[],listed=new Set(manifest.files.map(f=>f.stored))
    for(const a of sql.prepare('SELECT DISTINCT stored FROM attachments WHERE stored IS NOT NULL').all())
      if(!listed.has(path.basename(a.stored)))problems.push({what:'file',text:'자료 목록에 없는 자료입니다: '+a.stored,stored:a.stored})
    const notes=[]
    if(full){
      for(const {key,value} of sql.prepare('SELECT key,value FROM settings').all())if(table[key]?.scope!=='project'||!table[key].ok(JSON.parse(value)))notes.push('이 버전에서 쓸 수 없는 설정: '+key)
      const silent=one('SELECT count(*) FROM items i WHERE NOT EXISTS(SELECT 1 FROM events e WHERE e.item_id=i.id)')
      if(silent)notes.push('이력이 없는 작업 '+silent+'개')
    }
    return {problems,notes}
  }catch(err){return broken('DB를 읽을 수 없습니다. '+err.message)}finally{try{sql?.close()}catch{}}
}
// full reads every byte. seen carries hashes between backups, so a shared file is read once.
export async function inspect(x,{full=false,seen=new Map()}={}){
  const at=Date.now(),fail=text=>({state:'broken',at,problems:[{what:'database',text}],notes:[]})
  if(!x.manifest)return {...x.check,at,notes:[]}
  const file=path.join(x.dir,'board.sqlite')
  if(!fs.existsSync(file))return fail('board.sqlite가 없습니다.')
  const db=inspectDb(file,x.manifest,full)
  if(db.broken)return fail(db.broken)
  const problems=[...db.problems]
  if(full&&await digest(file)!==x.manifest.database.hash)problems.push({what:'database',text:'DB가 백업한 뒤에 바뀌었습니다.'})
  for(const f of x.manifest.files){
    // It was already lost when this backup was made. The backup itself is whole.
    if(f.missing)continue
    const bad=text=>problems.push({what:'file',text:text+f.stored,stored:f.stored,hash:f.hash})
    if(!storedName.test(f.stored||'')||!hashName.test(f.hash||'')){problems.push({what:'file',text:'자료 이름이 올바르지 않습니다.'});continue}
    const at=fileOf(x,f),size=sizeOf(at)
    if(size===null)bad('자료가 없습니다: ')
    else if(size!==f.size)bad('자료 크기가 다릅니다: ')
    else if(full){
      if(!seen.has(at))seen.set(at,await digest(at).catch(()=>null))
      if(seen.get(at)!==f.hash)bad('자료 내용이 손상되었습니다: ')
    }
  }
  return {state:problems.length?'partial':full?'full':'basic',at,problems,notes:db.notes}
}
export function record(x,check){
  const {notes,...rest}=check,file=path.join(x.dir,'check.json')
  // A backup on a disk that cannot be written is still a backup.
  try{writeFile(file,JSON.stringify({...rest,...(check.state==='full'?{full_at:check.at}:x.check?.full_at?{full_at:x.check.full_at}:{}),...(check.trial_at||x.check?.trial_at?{trial_at:check.trial_at||x.check.trial_at}:{})},null,2)+'\n')}catch{}
}
// Looks and tells. Nothing is repaired or thrown away.
export async function verifyBackups(board,{id,full=false}={}){
  const list=id==null?entries(folderOf(board)):[entry(board,id)],seen=new Map(),result=[],hurt=new Map()
  for(const x of list){
    // What a full check found cannot be cleared by a lighter one.
    const check=await inspect(x,{full:full||damaged(x),seen})
    if(!fs.existsSync(x.dir))continue // removed meanwhile
    if(x.manifest)record(x,check)
    for(const p of check.problems)if(p.hash)hurt.set(p.hash,{...p,backups:[...(hurt.get(p.hash)?.backups||[]),x.id]})
    result.push({id:x.id,name:x.manifest?.name||'',state:check.state,stateName:states[check.state],checked_at:check.at,problems:check.problems,notes:check.notes})
  }
  const files=[]
  for(const f of hurt.values()){
    const own=path.join(board.place.attachments,f.stored),good=fs.existsSync(own)&&await digest(own).catch(()=>null)===f.hash
    files.push({stored:f.stored,backups:f.backups,copy:good?own:null,fix:good?'운영 자료에 정상 사본이 있습니다. 새 백업을 만들면 공용 자료도 정상 사본으로 바뀝니다.':'정상 사본을 찾지 못했습니다. 이 자료를 뺀 나머지는 복원할 수 있습니다.'})
  }
  return {status:'checked',full,ok:result.every(x=>['basic','full'].includes(x.state)),backups:result,files}
}

// A folder that restores without the shared files. It has the same layout as the data folder.
export async function exportBackup(board,{id,to,partial=false},actor=person()){
  const out=pathFrom(board,clean(to??'',1000,'내보낼 위치 to',{line:true,empty:false}))
  const x=id==null?undefined:entry(board,id)
  let hurt=[]
  if(x){
    const check=await inspect(x,{full:true})
    record(x,check)
    if(check.state==='broken')refuse('broken_backup','복원할 수 없는 백업입니다.',{problems:check.problems})
    if(check.state==='partial'&&!partial)refuse('partial_backup','일부가 손상된 백업입니다. 남은 자료만 내보내려면 partial을 켜세요.',{problems:check.problems})
    hurt=check.problems
  }
  const db=x?undefined:live(board)||refuse('no_board','아직 이 프로젝트에 기록이 없습니다.')
  const name=board.place.name.replace(/[^\p{L}\p{N}_-]+/gu,'-')+'-'+(id||stamp()+'-'+randomUUID().slice(0,8)),dir=path.join(out,name),tmp=path.join(out,'.tmp-'+randomUUID())
  if(fs.existsSync(dir))refuse('exists','같은 이름의 폴더가 있습니다.',{folder:dir})
  try{
    fs.mkdirSync(path.join(tmp,'attachments'),{recursive:true})
    const old=x?.manifest,listed=new Map(old?.files.map(f=>[f.stored,f]))
    const manifest=await write(tmp,{copyDb:file=>x?fs.promises.copyFile(path.join(x.dir,'board.sqlite'),file):db.sql.prepare('VACUUM INTO ?').run(file),
      sourceOf:s=>x?listed.has(s)&&hashName.test(listed.get(s).hash||'')?fileOf(x,listed.get(s)):'':path.join(board.place.attachments,s),target:f=>path.join(tmp,'attachments',f.stored),
      info:{id:name,kind:old?.kind||'manual',name:old?.name||'',standalone:true,project_name:board.place.name,created_at:old?.created_at||Date.now(),created_by:old?.created_by||actor.name,exported_at:Date.now()}})
    const check=await inspect({dir:tmp,manifest},{full:true})
    if(check.state!=='full')refuse('export_failed','내보낸 백업이 검사를 통과하지 못했습니다.',{problems:check.problems})
    record({dir:tmp},check)
    await rename(tmp,dir)
    return {status:'saved',folder:dir,files:manifest.files.length,missing:missing(manifest),...(hurt.length?{problems:hurt}:{})}
  }catch(err){
    if(err instanceof BoardError)throw err
    refuse('export_failed','백업을 내보내지 못했습니다. '+err.message,{cause:err.message})
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
