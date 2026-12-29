import fs from 'node:fs'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {home} from '../core/place.mjs'

// The workers of every project on this PC share one number of places. Taking the last one is a
// single transaction in a small file of this PC, so two projects can never both get it. Nobody
// has to give a place back: when it looks full, places whose run is over are taken away first.
function open(){
  fs.mkdirSync(home(),{recursive:true})
  const sql=new DatabaseSync(path.join(home(),'places.sqlite'))
  sql.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS places(ticket TEXT PRIMARY KEY,file TEXT NOT NULL,at INTEGER NOT NULL)')
  return sql
}
// free: its run is over or waits. none: no run was written for it. held: it works, or cannot be read.
function use(file,ticket){
  if(!fs.existsSync(file))return 'free'
  let sql
  try{
    sql=new DatabaseSync(file,{readOnly:true})
    const r=sql.prepare("SELECT status FROM runs WHERE json_extract(detail,'$.place')=? ORDER BY started_at DESC LIMIT 1").get(ticket)
    return !r?'none':['starting','running'].includes(r.status)?'held':'free'
  }catch{return 'held'}finally{sql?.close()}
}
const JUST=60000
export function takePlace(ticket,file,limit,now=Date.now()){
  const sql=open()
  try{
    sql.exec('BEGIN IMMEDIATE')
    // A worker that waited comes back with the ticket it had.
    sql.prepare('DELETE FROM places WHERE ticket=?').run(ticket)
    const count=()=>sql.prepare('SELECT count(*) n FROM places').get().n
    if(count()>=limit)for(const p of sql.prepare('SELECT * FROM places').all()){
      const state=use(p.file,p.ticket)
      // One taken a moment ago may not have its run written yet.
      if(state==='free'||state==='none'&&now-p.at>JUST)sql.prepare('DELETE FROM places WHERE ticket=?').run(p.ticket)
    }
    const free=count()<limit
    if(free)sql.prepare('INSERT INTO places VALUES(?,?,?)').run(ticket,file,now)
    sql.exec('COMMIT')
    return free
  }finally{sql.close()}
}
export function givePlace(ticket){
  if(!ticket||!fs.existsSync(path.join(home(),'places.sqlite')))return
  const sql=open()
  try{sql.prepare('DELETE FROM places WHERE ticket=?').run(ticket)}finally{sql.close()}
}
