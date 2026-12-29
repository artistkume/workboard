import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {refuse} from './error.mjs'

// Where things are. Work data belongs to the project folder, settings of this PC and of the
// person to the home folder. Looking never creates a file.
export const home=()=>process.env.WORKBOARD_HOME||path.join(os.homedir(),'.rkard-workboard')
export const samePath=(a,b)=>{const n=x=>process.platform==='win32'?path.resolve(x).toLowerCase():path.resolve(x);return n(a)===n(b)}
export const inside=(root,file)=>{const r=path.relative(root,file);return r===''||r!=='..'&&!r.startsWith('..'+path.sep)&&!path.isAbsolute(r)}

// A linked Git worktree shares the board of its main checkout. Its .git is a file that names
// the shared folder, so no Git is started to find it.
function mainOf(dir){
  try{
    const git=path.join(dir,'.git'),st=fs.lstatSync(git)
    if(st.isDirectory())return dir
    const target=/^gitdir:\s*(.+)$/m.exec(fs.readFileSync(git,'utf8'))?.[1]?.trim()
    if(!target)return dir
    const own=path.resolve(dir,target),common=path.resolve(own,fs.readFileSync(path.join(own,'commondir'),'utf8').trim())
    return path.basename(common)==='.git'?path.dirname(common):dir
  }catch{return dir}
}
function up(from,found){
  for(let at=from;;at=path.dirname(at)){
    if(found(at))return at
    if(path.dirname(at)===at)return
  }
}
export function locate(dir){
  if(typeof dir!=='string'||!dir||!fs.existsSync(dir))refuse('no_folder','프로젝트 폴더를 찾지 못했습니다. 경로를 확인하세요.',{dir})
  const from=fs.realpathSync.native(dir)
  if(!fs.statSync(from).isDirectory())refuse('no_folder','프로젝트는 폴더로 지정합니다.',{dir})
  // From a linked worktree the same place in the main checkout is meant. A .workboard folder that
  // Git copied into the worktree is not another project.
  const checkout=up(from,at=>fs.existsSync(path.join(at,'.git'))),main=checkout&&mainOf(checkout)
  const linked=main&&!samePath(main,checkout)&&fs.existsSync(main)
  const start=linked?up(path.join(main,path.relative(checkout,from)),fs.existsSync):from
  // The nearest folder that has a board or a repository. A plain folder is its own project.
  const root=up(start,at=>fs.existsSync(path.join(at,'.workboard'))&&!samePath(at,os.homedir())||fs.existsSync(path.join(at,'.git')))||start
  const pointer=path.join(root,'.workboard','location.json')
  let data=path.join(root,'.workboard','data')
  if(fs.existsSync(pointer)){
    let value
    try{value=readJson(pointer)?.data}catch{}
    if(typeof value!=='string'||!value)refuse('bad_location','.workboard/location.json의 data 경로를 확인하세요.',{pointer})
    data=path.resolve(root,value)
  }
  // from and checkout tell where the caller stands, for paths written relative to that folder.
  return {root,from,checkout:linked?checkout:null,data,file:path.join(data,'board.sqlite'),attachments:path.join(data,'attachments'),name:path.basename(root)}
}
// Records of 3.x lie elsewhere and are not read here. That they are there is all this tells, so that
// an empty board does not look like lost work.
export function olderRecords({file,root}){
  if(fs.existsSync(file))return
  const has=(...f)=>fs.existsSync(path.join(root,...f)),found=['.local/work-board','.workboard/local'].flatMap(d=>[d+'/board.sqlite',d+'/board.json']).find(f=>has(f))
  // Some kept them in a document. Without the settings of 3.x beside it, that is just a document.
  const doc=found||has('HANDOFF.md')&&has('.workboard/config.json')&&'HANDOFF.md'
  return doc?path.join(root,doc):undefined
}
// Windows refuses to replace a file for the moment another program reads it.
function replace(tmp,file){
  for(let i=0;;i++)try{return fs.renameSync(tmp,file)}catch(err){
    if(i>40||!['EPERM','EACCES','EBUSY'].includes(err.code))throw err
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10)
  }
}
export function writeFile(file,text){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const tmp=file+'.'+process.pid+'.'+Math.random().toString(36).slice(2)
  try{fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});replace(tmp,file)}
  finally{fs.rmSync(tmp,{force:true})}
}
export function readJson(file,fallback={}){
  if(!fs.existsSync(file))return fallback
  return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
}
// Small files of this PC that several processes change. The lock is held for one rewrite only.
export function changeJson(file,fn){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const lock=file+'.lock',until=Date.now()+3000
  for(;;)try{fs.mkdirSync(lock);break}catch(err){
    if(err.code!=='EEXIST'&&err.code!=='EPERM')throw err
    try{if(Date.now()-fs.statSync(lock).mtimeMs>10000){fs.rmdirSync(lock);continue}}catch{}
    if(Date.now()>until)refuse('busy','다른 프로그램이 설정을 저장하는 중입니다. 다시 시도하세요.')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25)
  }
  try{
    const value=readJson(file),result=fn(value)
    writeFile(file,JSON.stringify(value,null,2)+'\n')
    return result
  }finally{try{fs.rmdirSync(lock)}catch{}}
}
