import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {APPLICATION} from '../core/schema.mjs'
import {home} from '../core/place.mjs'
import {parse} from './handoff.mjs'

// Reads a 3.x project without leaving a trace in it. A database is copied to a temporary folder
// and only the copy is opened, since SQLite may write next to a file even when it only reads.
export class Stop extends Error{}
export const stop=message=>{throw new Stop(message)}
export const sha=data=>createHash('sha256').update(data).digest('hex')
const has=(...p)=>fs.existsSync(path.join(...p))
const text=file=>fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')
export const plainNames=['기획','구현','검토','아트','프론트엔드','백엔드','디자인','테스트','Planning','Development','Review']

// Where the records are. A project may be named by its folder, its data folder or the file itself.
export function find(from){
  if(!from||!fs.existsSync(from))stop('원본을 찾지 못했습니다: '+(from||'--from이 비어 있음'))
  const at=fs.realpathSync.native(from),file=fs.statSync(at).isFile()
  const dir=file?path.dirname(at):at
  const project=d=>/^(.+)[\\/](?:\.local[\\/]work-board|\.workboard[\\/]local)(?:[\\/]backups)?$/.exec(d)?.[1]
  const inFolder=(d,root)=>has(d,'board.sqlite')?{kind:'sqlite',file:path.join(d,'board.sqlite'),data:d,root}:has(d,'board.json')?{kind:'json',file:path.join(d,'board.json'),data:d,root}:undefined
  if(file){
    const name=path.basename(at)
    if(name==='HANDOFF.md')return {kind:'handoff',file:at,root:dir}
    if(/\.sqlite$/.test(name))return {kind:'sqlite',file:at,data:dir,root:project(dir)}
    if(name==='board.json')return {kind:'json',file:at,data:dir,root:project(dir)}
    if(/\.json$/.test(name))return {kind:'export',file:at}
    stop('board.sqlite, board.json, tasks.json이나 HANDOFF.md를 지정하세요.')
  }
  // 3.x keeps to the older folder while it has records.
  return inFolder(at,project(at))||inFolder(path.join(at,'.local/work-board'),at)||inFolder(path.join(at,'.workboard/local'),at)||
    (has(at,'tasks.json')?{kind:'export',file:path.join(at,'tasks.json')}:undefined)||
    (has(at,'HANDOFF.md')?{kind:'handoff',file:path.join(at,'HANDOFF.md'),root:at}:undefined)||
    stop('이 폴더에서 3.x 작업판 기록을 찾지 못했습니다: '+at)
}

const settingFiles={config:'.workboard/config.json',kinds:'.workboard/kinds.json',systems:'.workboard/systems.json',profile:'.workboard/profile.json'}
function filesOf(at){
  const list={main:at.file},add=(k,f)=>{if(fs.existsSync(f))list[k]=f}
  if(at.kind==='sqlite')for(const s of ['-journal','-wal'])add(s,at.file+s)
  if(at.kind==='sqlite'&&at.data)add('older',path.join(at.data,'board.json'))
  if(at.data)add('policy',path.join(at.data,'automation.json'))
  if(at.root){
    for(const [k,f] of Object.entries(settingFiles))add(k,path.join(at.root,f))
    add('details',path.join(at.root,'.workboard/details.json'))
    if(!list.details)add('details',path.join(at.root,'docs/work-board-details.json'))
    add('handoff',path.join(at.root,'HANDOFF.md'))
    // Settings of this PC are read to make a suggestion and never written.
    for(const k of ['routing','intake'])add(k,path.join(home(),sha(at.root)+'.'+k+'.json'))
  }
  return list
}
// What proves that the source stayed as it was: every file that was read, and the names beside it.
export function fingerprint(at){
  const files={}
  for(const f of Object.values(filesOf(at)))files[f]=sha(fs.readFileSync(f))
  return {files,beside:at.data?fs.readdirSync(at.data).sort():[]}
}
export const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)

const blank=()=>({items:[],done:{},hidden:{},outbox:{}})
function readJson(file){
  if(fs.existsSync(file+'.lock'))stop('3.x 작업판이 저장하는 중입니다. 작업판을 끄고 다시 실행하세요.')
  const {registry={},...state}={...blank(),...JSON.parse(text(file))}
  if(!Array.isArray(state.items))stop('board.json의 형식을 읽지 못했습니다.')
  return {state,tasks:Object.values(registry)}
}
function readSqlite(file){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workboard-migrate-')),copy=path.join(dir,'board.sqlite')
  try{
    // A journal left by a crash belongs to the file. The copy is repaired with it, not the original.
    for(const s of ['','-journal','-wal'])if(fs.existsSync(file+s))fs.copyFileSync(file+s,copy+s)
    const sql=new DatabaseSync(copy)
    try{
      const pragma=name=>Object.values(sql.prepare('PRAGMA '+name).get())[0],all=q=>sql.prepare(q).all().map(r=>({...r}))
      if(pragma('application_id')===APPLICATION)stop('원본이 이미 4.x 작업판입니다. 이전할 필요가 없습니다.')
      const version=pragma('user_version')
      if(!version)return
      if(version>1)stop('이 도구가 모르는 형식입니다. 버전 '+version)
      if(pragma('quick_check')!=='ok')stop('원본 DB가 손상됐습니다. 3.x의 backups 폴더에 있는 사본으로 다시 실행하세요.')
      const state=sql.prepare('SELECT data FROM board_state WHERE id=1').get()?.data
      if(!state)stop('원본 DB에 작업판 상태가 없습니다.')
      const tasks=new Map(all('SELECT * FROM tasks ORDER BY number').map(r=>[r.id,{...JSON.parse(r.data),id:r.id,number:r.number,version:r.version,status:r.status,links:[],events:[]}]))
      for(const {task_id,...l} of all('SELECT * FROM task_links ORDER BY rowid'))tasks.get(task_id)?.links.push(l)
      for(const {task_id,...e} of all('SELECT * FROM task_events ORDER BY task_id,version'))tasks.get(task_id)?.events.push(e)
      const extra=name=>sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name)?all('SELECT * FROM '+name):[]
      return {state:{...blank(),...JSON.parse(state)},tasks:[...tasks.values()],words:extra('owner_words'),marks:extra('owner_marks'),guards:extra('guard_hits')}
    }finally{sql.close()}
  }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})}
}
function readExport(file){
  const data=JSON.parse(text(file))
  if(data.format!=='workboard-tasks-1'||!Array.isArray(data.tasks))stop('GitHub 백업의 tasks.json 형식이 아닙니다.')
  return {state:{...blank(),plan:data.plan},tasks:data.tasks.map(({body,resources,archived,...t})=>({...t,definition:archived?undefined:{body,resources},listed:!archived}))}
}
export function read(from){
  const at=find(from),before=fingerprint(at),files=filesOf(at)
  let got=at.kind==='export'?readExport(at.file):at.kind==='json'?readJson(at.file):at.kind==='sqlite'?readSqlite(at.file):undefined
  // A database that was only just made has no records yet and 3.x still used the older file.
  if(!got&&files.older)got=readJson(files.older)
  const raw={at,before,words:[],marks:[],guards:[],state:blank(),tasks:[],...got}
  for(const k of [...Object.keys(settingFiles),'details','policy','routing','intake'])if(files[k])raw[k]=JSON.parse(text(files[k]))
  raw.tasks=raw.tasks.map(r=>({title:'',links:[],events:[],depends:[],...r})).sort((a,b)=>a.number-b.number)
  // HANDOFF.md is the source of a project that keeps it. With SQLite it was taken in once.
  if(files.handoff&&at.kind!=='export'&&(raw.config?.storage!=='sqlite'||!raw.state.sqliteSource)||at.kind==='handoff')
    Object.assign(raw,{doc:files.handoff||at.file,...parse(text(files.handoff||at.file),raw)})
  if(!same(before,fingerprint(at)))stop('읽는 동안 원본이 바뀌었습니다. 3.x 작업판을 끄고 다시 실행하세요.')
  return raw
}
