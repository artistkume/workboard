import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {refuse} from './error.mjs'
import {inside} from './place.mjs'
import {clean,find} from './items.mjs'

const types={image:['png','jpg','jpeg','gif','webp','bmp','avif'],document:['md','txt','pdf','doc','docx','ppt','pptx','xls','xlsx','csv','html','json','hwp','hwpx'],log:['log','trx']}
const extension=f=>path.extname(f).slice(1).toLowerCase()
const url=v=>/^(https?|mailto):/i.test(v)
export const hashFile=file=>{
  const h=createHash('sha256'),fd=fs.openSync(file,'r'),part=Buffer.alloc(1<<20)
  try{for(let n;(n=fs.readSync(fd,part,0,part.length,null))>0;)h.update(part.subarray(0,n))}finally{fs.closeSync(fd)}
  return h.digest('hex')
}
// Copies what has to be kept before the database is locked. One content is stored once.
function keep(b,file,data,ext){
  const folder=b.place.attachments
  fs.mkdirSync(folder,{recursive:true})
  const tmp=path.join(folder,randomUUID()+'.tmp')
  try{
    if(data)fs.writeFileSync(tmp,data,{flag:'wx'});else fs.copyFileSync(file,tmp,fs.constants.COPYFILE_EXCL)
    const hash=hashFile(tmp),size=fs.statSync(tmp).size,name=hash+(ext?'.'+ext:'')
    const at=path.join(folder,name)
    if(!fs.existsSync(at))try{fs.renameSync(tmp,at)}catch(err){if(!fs.existsSync(at))throw err}
    return {stored:name,hash,size}
  }finally{fs.rmSync(tmp,{force:true})}
}
// A relative path means the folder the caller stands in, then the project. A reference written
// from a linked worktree points at the same file of the project, which outlives that worktree.
function whereIs(b,at){
  const {root,from=root}=b.place
  return [from,root].map(d=>path.resolve(d,at)).find(f=>fs.existsSync(f))||path.resolve(root,at)
}
// Runs outside the transaction. keep:true makes a copy of this moment. A result that lies outside
// the project, such as in a worker's own folder, is always copied, since that folder may go away.
export function prepare(b,f){
  if(!f||typeof f!=='object')refuse('bad_value','자료는 {location, title, purpose} 형식입니다.')
  if(f.data!==undefined){
    const bytes=Buffer.from(String(f.data),'base64'),ext=extension(f.location||f.title||'')||'png'
    if(!bytes.length||bytes.length>64*1024*1024)refuse('too_large','자료는 64MB까지 보관할 수 있습니다.')
    const made=keep(b,null,bytes,/^[a-z0-9]{1,8}$/.test(ext)?ext:'bin')
    return {...f,data:undefined,location:'attachments/'+made.stored,...made,kind:f.kind||(types.image.includes(ext)?'image':'file')}
  }
  const at=clean(f.location??'',2000,'자료 위치',{line:true,empty:false})
  if(f.kind==='commit'||/^[0-9a-f]{7,64}$/i.test(at)&&!fs.existsSync(whereIs(b,at)))return {...f,location:at,kind:'commit',repo:f.repo??null}
  if(url(at))return {...f,location:at,kind:f.kind||'link'}
  const file=whereIs(b,at),here=inside(b.place.root,file)&&!(b.place.checkout&&inside(b.place.checkout,file))
  let st
  try{st=fs.statSync(file)}catch{refuse('no_file','파일을 찾지 못했습니다: '+at,{location:at})}
  const ext=extension(file),kind=f.kind||Object.keys(types).find(k=>types[k].includes(ext))||'file'
  const twin=b.place.checkout&&inside(b.place.checkout,file)&&path.resolve(b.place.root,path.relative(b.place.checkout,file))
  const location=here?path.relative(b.place.root,file).replaceAll('\\','/'):twin&&fs.existsSync(twin)?path.relative(b.place.root,twin).replaceAll('\\','/'):file
  if(st.isFile()&&(f.keep||f.purpose==='result'&&!here))return {...f,location,kind,...keep(b,file,null,/^[a-z0-9]{1,8}$/.test(ext)?ext:'')}
  return {...f,location,kind,size:st.isFile()?st.size:null}
}
export function attach(b,f){
  if(!f.kind)refuse('bad_value','자료를 먼저 준비해야 합니다.')
  const owner={item_id:f.item!==undefined?find(b,f.item).id:null,record_id:f.record??null,question_id:f.question??null,approval_id:f.approval??null}
  if(!Object.values(owner).some(Boolean))refuse('bad_value','연결할 작업을 item에 적어 주세요.')
  const purpose=f.purpose||'reference'
  if(!['reference','result'].includes(purpose))refuse('bad_value','purpose는 reference 참고 자료 또는 result 결과입니다.')
  if(!['image','document','file','link','commit','log'].includes(f.kind))refuse('bad_value','자료 종류를 확인하세요.')
  const same=b.db.get('SELECT id FROM attachments WHERE item_id IS ? AND record_id IS ? AND question_id IS ? AND approval_id IS ? AND location=? AND hash IS ? AND purpose=? AND removed_at IS NULL',...Object.values(owner),f.location,f.hash??null,purpose)
  if(same)return {status:'already',id:same.id}
  const id=randomUUID()
  b.db.insert('attachments',{id,...owner,purpose,kind:f.kind,title:clean(f.title||'',200,'제목',{line:true}),location:f.location,repo:f.repo??null,stored:f.stored??null,hash:f.hash??null,size:f.size??null,added_by:b.actor.name,at:b.now})
  b.event('attached',owner.item_id,f.title||f.location,{kind:f.kind,purpose})
  return {status:'attached',id}
}
const row=(b,id)=>b.db.get('SELECT * FROM attachments WHERE id=?',id??null)||refuse('not_found','자료를 찾지 못했습니다.',{attachment:id??null})
export const pathOf=(b,a)=>a.stored?path.join(b.place.attachments,path.basename(a.stored)):['link','commit'].includes(a.kind)||url(a.location)?null:path.resolve(b.place.root,a.location)
export function shown(b,a){
  const file=pathOf(b,a)
  return {id:a.id,purpose:a.purpose,kind:a.kind,title:a.title||path.basename(a.location),location:a.location,repo:a.repo,kept:!!a.stored,size:a.size,at:a.at,by:a.added_by,...(file&&!fs.existsSync(file)?{missing:true}:{})}
}
// Only the link goes. The original is never deleted, and a kept copy stays for the history.
export function detach(b,{attachment}){
  const a=row(b,attachment)
  if(a.removed_at)return {status:'already'}
  b.db.update('attachments',a.id,{removed_at:b.now})
  b.event('detached',a.item_id,a.title||a.location)
  return {status:'saved'}
}
export function relink(b,{attachment,file}){
  const a=row(b,attachment)
  b.db.update('attachments',a.id,{location:file.location,kind:file.kind,repo:file.repo??a.repo,stored:file.stored??null,hash:file.hash??null,size:file.size??null})
  b.event('relinked',a.item_id,file.location,{before:a.location,stored:a.stored})
  return {status:'saved'}
}
export function readFile(b,{attachment,offset:from=0,length=700000}){
  const offset=Math.max(0,Math.trunc(from))
  const a=row(b,attachment),file=pathOf(b,a)
  if(!file)return {location:a.location,kind:a.kind}
  if(!fs.existsSync(file))refuse('missing','연결한 원본을 찾지 못했습니다. 새 위치로 다시 연결하세요.',{location:a.location})
  const size=fs.statSync(file).size,n=Math.max(0,Math.min(length,700000,size-offset)),bytes=Buffer.alloc(n),fd=fs.openSync(file,'r')
  try{fs.readSync(fd,bytes,0,n,offset)}finally{fs.closeSync(fd)}
  return {data:bytes.toString('base64'),size,more:offset+n<size,ext:extension(file),kind:a.kind}
}

export function addTags(b,id,names,replace=false){
  if(!Array.isArray(names)||names.length>30)refuse('bad_value','태그는 30개까지입니다.')
  const want=[...new Set(names.map(n=>clean(n,40,'태그',{line:true,empty:false})))]
  const had=b.db.all('SELECT t.name FROM item_tags x JOIN tags t ON t.id=x.tag_id WHERE x.item_id=?',id).map(x=>x.name)
  if(replace)b.db.run('DELETE FROM item_tags WHERE item_id=?',id)
  for(const n of want){
    b.db.run('INSERT OR IGNORE INTO tags(name) VALUES(?)',n)
    b.db.run('INSERT OR IGNORE INTO item_tags SELECT ?,id FROM tags WHERE name=?',id,n)
  }
  if(replace?had.join()!==want.join():want.some(n=>!had.includes(n)))b.event('tagged',id,want.join(', '))
}
// Renaming to a name that exists joins the two.
export function renameTag(b,{tag,to}){
  const a=b.db.get('SELECT * FROM tags WHERE name=?',tag??'')||refuse('not_found','태그를 찾지 못했습니다.'),name=clean(to??'',40,'태그',{line:true,empty:false})
  const other=b.db.get('SELECT * FROM tags WHERE name=? AND id<>?',name,a.id)
  if(other){
    b.db.run('INSERT OR IGNORE INTO item_tags SELECT item_id,? FROM item_tags WHERE tag_id=?',other.id,a.id)
    b.db.run('DELETE FROM item_tags WHERE tag_id=?',a.id)
    b.db.run('DELETE FROM tags WHERE id=?',a.id)
  }else b.db.run('UPDATE tags SET name=? WHERE id=?',name,a.id)
  b.event('tag.renamed',undefined,a.name+' → '+name)
  return {status:other?'joined':'saved'}
}
export const tags=(b,{text=''}={})=>b.db.all('SELECT t.name,count(x.item_id) count FROM tags t LEFT JOIN item_tags x ON x.tag_id=t.id WHERE instr(lower(t.name),lower(?)) GROUP BY t.id ORDER BY count DESC,t.name LIMIT 200',text)
