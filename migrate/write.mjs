import fs from 'node:fs'
import path from 'node:path'
import {Database} from '../core/db.mjs'
import {locate,writeFile} from '../core/place.mjs'
import {fingerprint,same,stop} from './source.mjs'
import {check,clean} from './check.mjs'
import {keep} from './files.mjs'
import {markdown} from './report.mjs'

const order=['items','links','runs','events','records','record_items','questions','approvals','attachments','schedules']
const alive=pid=>{try{process.kill(pid,0);return true}catch(err){return err.code==='EPERM'}}
export function target(to){
  if(to&&fs.existsSync(to)&&fs.statSync(to).isFile())stop('원본이 파일이면 옮길 프로젝트 폴더를 --to로 적어 주세요.')
  if(!to||!fs.existsSync(to))stop('옮길 프로젝트 폴더를 찾지 못했습니다: '+(to||'--to가 비어 있음'))
  return locate(to)
}
export function refuseExisting(place){
  if(fs.existsSync(place.file))stop('이미 4.x 작업판이 있습니다. 덮어쓰지 않습니다: '+place.file+'\n이전하기 전에 새로 적은 기록뿐이면 backup.export로 보관하고 '+place.data+' 폴더의 이름을 바꾼 뒤 다시 실행하세요.')
}
// Everything is made beside its final place and moved there in one step after it was checked, so
// a run that dies leaves nothing the workboard would open. The next run clears what it left.
export function write(raw,made,place){
  refuseExisting(place)
  const parent=path.dirname(place.data),name=path.basename(place.data)+'.migrating-',had=fs.existsSync(parent)
  for(const f of had?fs.readdirSync(parent):[])if(f.startsWith(name)){
    if(alive(Number(f.slice(name.length))))stop('다른 이전이 진행 중입니다. 끝난 뒤 다시 실행하세요.')
    fs.rmSync(path.join(parent,f),{recursive:true,force:true,maxRetries:5})
  }
  const data=path.join(parent,name+process.pid),stage={...place,data,file:path.join(data,'board.sqlite'),attachments:path.join(data,'attachments')}
  try{
    fs.mkdirSync(data,{recursive:true})
    const copies=new Map()
    for(const a of made.rows.attachments)if(a.from){
      if(!copies.has(a.from))copies.set(a.from,keep(stage.attachments,a.from))
      Object.assign(a,copies.get(a.from))
    }
    const db=new Database(stage,{create:true})
    let report
    try{
      db.tx(()=>fill(db,made,raw))
      const problems=check(raw,db,stage)
      if(problems.length)stop('옮긴 내용이 원본과 달라 중단했습니다.\n'+problems.slice(0,20).join('\n'))
      report=summary(raw,made,db,place)
      // One file on its own, with nothing left beside it, is what gets moved.
      db.sql.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    }finally{db.close()}
    const folder=path.join(data,'migration'),save=(f,v)=>writeFile(path.join(folder,f),typeof v==='string'?v:JSON.stringify(v,null,2)+'\n')
    save('report.json',report)
    save('report.md',markdown(report))
    save('originals.json',{state:made.leftover.state,marks:made.leftover.marks,guards:made.leftover.guards,...Object.fromEntries(['config','kinds','systems','profile','details','policy','routing','intake'].filter(k=>raw[k]).map(k=>[k,raw[k]]))})
    if(made.settings.suggestion)save('pc-settings.json',made.settings.suggestion)
    if(!same(raw.before,fingerprint(raw.at)))stop('옮기는 동안 원본이 바뀌었습니다. 3.x 작업판을 끄고 다시 실행하세요.')
    refuseExisting(place)
    settle(data,place.data)
    return report
  }finally{
    fs.rmSync(data,{recursive:true,force:true,maxRetries:5})
    if(!had&&!fs.readdirSync(parent).length)fs.rmdirSync(parent)
  }
}
// A scanner may hold a new file for a moment on Windows.
function rename(from,to){
  for(let i=0;;i++)try{return fs.renameSync(from,to)}catch(err){
    if(!['EPERM','EBUSY','EACCES'].includes(err.code)||i>=20)throw err
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100)
  }
}
function settle(from,to){
  if(!fs.existsSync(to))return rename(from,to)
  // The folder is there without records. The database goes last, since it is what makes it a board.
  for(const f of fs.readdirSync(from).sort((a,b)=>(a==='board.sqlite')-(b==='board.sqlite'))){
    const at=path.join(to,f)
    if(f==='attachments'&&fs.existsSync(at)){for(const x of fs.readdirSync(path.join(from,f)))if(!fs.existsSync(path.join(at,x)))rename(path.join(from,f,x),path.join(at,x));continue}
    if(f==='migration')fs.rmSync(at,{recursive:true,force:true})
    if(f==='migration'||!fs.existsSync(at))rename(path.join(from,f),at)
  }
}
function fill(db,made,raw){
  // A record may come before the one it replaces, and references are checked at the end.
  db.sql.exec('PRAGMA defer_foreign_keys=ON')
  const {rows,at}=made
  for(const [key,value] of Object.entries(rows.settings))db.insert('settings',{key,value:JSON.stringify(value)})
  for(const table of order)for(const row of rows[table]){
    if(!('from' in row)){db.insert(table,row);continue}
    const {from,...rest}=row
    db.insert(table,rest)
  }
  for(const {item_id,name} of rows.tags){
    db.run('INSERT OR IGNORE INTO tags(name) VALUES(?)',name)
    db.run('INSERT OR IGNORE INTO item_tags SELECT ?,id FROM tags WHERE name=?',item_id,name)
  }
  db.run("UPDATE meta SET value=? WHERE key='sequence'",String(made.sequence))
  db.insert('events',{at,actor:'migration',kind:'migrated',text:'작업판 3.x에서 이전',data:JSON.stringify({tasks:raw.tasks.length})})
  db.run('INSERT INTO meta VALUES(?,?)','migrated',JSON.stringify({at,from:raw.at.file,lastEvent:db.revision()}))
}
export function counts(made){
  const {rows}=made,by=(list,k)=>list.reduce((n,x)=>({...n,[x[k]]:(n[x[k]]||0)+1}),{})
  const tasks=rows.items.filter(x=>x.type==='task'),kept=new Map(rows.attachments.filter(a=>a.from).map(a=>[a.from,a]))
  return {tasks:tasks.length,status:by(tasks,'status'),groups:rows.items.length-tasks.length,links:rows.links.length,runs:rows.runs.length,events:rows.events.length,records:by(rows.records,'type'),questions:rows.questions.length,approvals:rows.approvals.length,
    attachments:rows.attachments.length,files:kept.size,bytes:[...kept.keys()].reduce((n,f)=>n+fs.statSync(f).size,0),schedules:rows.schedules.length}
}
export function summary(raw,made,db,place){
  return {format:'workboard-migration-1',at:made.at,source:{kind:raw.at.kind,file:raw.at.file,root:raw.at.root??null,files:raw.before.files},target:place.data,
    ...(db?{lastEvent:db.revision(),checks:clean(db)}:{}),counts:counts(made),held:made.held,review:made.review,settings:{moved:made.rows.settings,left:made.settings.left,suggested:!!made.settings.suggestion}}
}
