import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {APPLICATION,VERSION,versions} from './schema.mjs'
import {refuse,BoardError} from './error.mjs'

const guide=path.join(import.meta.dirname,'../docs/data-format.md')
const locked=err=>/database (table )?is (locked|busy)/i.test(err?.message||'')
const busy=()=>refuse('busy','다른 작업이 저장하는 중입니다. 입력한 내용은 그대로이니 다시 시도하세요.')

// One open file. Rows are read and written one at a time, never the whole board, and a write
// holds the lock only while its own statements run.
export class Database{
  #cache=new Map()
  depth=0
  timing={calls:0,slow:0,waited:0,longest:0,errors:0}
  constructor(place,{create=false,readOnly=false}={}){
    this.place=place
    const exists=fs.existsSync(place.file)
    if(!exists&&!create)refuse('no_board','아직 이 프로젝트에 기록이 없습니다.')
    if(!exists){
      fs.mkdirSync(place.data,{recursive:true})
      // Kept out of Git unless the project decides otherwise by editing this file.
      const ignore=path.join(place.data,'.gitignore')
      if(!fs.existsSync(ignore))fs.writeFileSync(ignore,'*\n')
    }
    this.sql=new DatabaseSync(place.file,{readOnly})
    try{
      this.sql.exec('PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF')
      this.#prepareFormat(readOnly)
    }catch(err){this.sql.close();if(locked(err))busy();throw err}
  }
  // The version of the file, or a refusal when it is not one this program may write.
  #format(){
    const app=this.pragma('application_id'),version=this.pragma('user_version')
    if(app===APPLICATION&&version>VERSION)refuse('newer_board','더 새로운 작업판이 만든 자료입니다. 작업판을 업데이트하세요.',{found:version,supported:VERSION})
    if(app?app!==APPLICATION:this.get('SELECT 1 x FROM sqlite_master LIMIT 1'))refuse('other_format','이 파일은 4.x 작업판 형식이 아닙니다. 이전 도구로 옮기세요.')
    return version
  }
  #prepareFormat(readOnly){
    // Asked in one view. Another process may be making the same file at this moment.
    const version=this.read(()=>this.#format())
    if(version===VERSION)return
    if(readOnly)refuse('old_board','먼저 작업판에서 한 번 열어 형식을 맞추세요.')
    if(version)this.beforeUpgrade()
    else this.#journal()
    this.tx(()=>{
      for(let v=this.#format();v<VERSION;v++)this.sql.exec(versions[v])
      this.sql.exec(`PRAGMA application_id=${APPLICATION}; PRAGMA user_version=${VERSION}`)
      this.run("INSERT OR IGNORE INTO meta VALUES('project',?),('created',?),('sequence','0')",randomUUID(),String(Date.now()))
    })
    const copy=path.join(this.place.data,'README.md')
    if(fs.existsSync(guide))try{fs.copyFileSync(guide,copy)}catch(err){if(!fs.existsSync(copy))throw err}
  }
  // SQLite does not wait by itself when several processes ask for this at once.
  #journal(){
    for(const until=Date.now()+4000;;)try{return this.sql.exec('PRAGMA journal_mode=WAL')}catch(err){
      if(!locked(err)||Date.now()>until)throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20)
    }
  }
  // The file as it was, next to the ordinary backups, before its structure changes.
  beforeUpgrade(){
    const folder=path.join(this.place.data,'before-upgrade')
    fs.mkdirSync(folder,{recursive:true})
    const file=path.join(folder,`board-v${this.pragma('user_version')}-${Date.now()}-${process.pid}.sqlite`)
    this.sql.prepare('VACUUM INTO ?').run(file)
  }
  pragma(name){return Object.values(this.sql.prepare('PRAGMA '+name).get()||{})[0]}
  statement(q){
    let s=this.#cache.get(q)
    if(!s){s=this.sql.prepare(q);if(this.#cache.size>400)this.#cache.clear();this.#cache.set(q,s)}
    return s
  }
  get(q,...a){const r=this.statement(q).get(...a);return r&&{...r}}
  all(q,...a){return this.statement(q).all(...a).map(r=>({...r}))}
  value(q,...a){const r=this.statement(q).get(...a);return r&&Object.values(r)[0]}
  run(q,...a){return this.statement(q).run(...a)}
  insert(table,row){
    const keys=Object.keys(row)
    return this.run(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(()=>'?').join(',')})`,...Object.values(row))
  }
  update(table,id,row){
    const keys=Object.keys(row)
    return this.run(`UPDATE ${table} SET ${keys.map(k=>k+'=?').join(',')} WHERE id=?`,...Object.values(row),id)
  }
  // Changes made together stay together. Nothing slow, such as a program or the network, may
  // run inside: the callback is synchronous.
  tx(fn){
    if(this.depth)return fn()
    const asked=performance.now()
    let began=asked
    for(let i=0;;i++)try{this.sql.exec('BEGIN IMMEDIATE');break}catch(err){
      if(!locked(err)){this.timing.errors++;throw err}
      if(i)busy()
    }
    began=performance.now()
    this.depth++
    try{
      const result=fn()
      if(result instanceof Promise)throw Error('asynchronous transaction')
      this.sql.exec('COMMIT')
      this.#told()
      return result
    }catch(err){
      if(this.sql.isTransaction!==false)try{this.sql.exec('ROLLBACK')}catch{}
      if(!(err instanceof BoardError))this.timing.errors++
      if(locked(err))busy()
      throw err
    }finally{this.depth--;this.measure(began-asked,performance.now()-began)}
  }
  // One of several changes in a transaction. When it is refused only its own rows go back.
  part(fn){
    this.sql.exec('SAVEPOINT part')
    try{const result=fn();this.sql.exec('RELEASE part');return result}
    catch(err){this.sql.exec('ROLLBACK TO part; RELEASE part');throw err}
  }
  // Programs that show the board watch this small file. Windows reports a change of the database
  // itself late while it stays open.
  #told(){try{fs.writeFileSync(path.join(this.place.data,'.changed'),String(Date.now()))}catch{}}
  // One consistent view for reads that ask more than once.
  read(fn){
    if(this.depth)return fn()
    const began=performance.now()
    this.sql.exec('BEGIN');this.depth++
    try{return fn()}catch(err){if(locked(err))busy();throw err}finally{this.depth--;try{this.sql.exec('COMMIT')}catch{};this.measure(0,performance.now()-began)}
  }
  measure(waited,took){
    const t=this.timing
    t.calls++;t.waited+=waited;t.longest=Math.max(t.longest,took)
    if(waited+took>500)t.slow++
  }
  // Every change writes at least one event, so the newest event number is the revision.
  revision(){return this.value('SELECT coalesce(max(id),0) FROM events')}
  number(){
    this.run("UPDATE meta SET value=CAST(value AS INTEGER)+1 WHERE key='sequence'")
    return Number(this.value("SELECT value FROM meta WHERE key='sequence'"))
  }
  project(){return this.value("SELECT value FROM meta WHERE key='project'")}
  close(){this.#cache.clear();this.sql.close()}
}
