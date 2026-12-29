import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'

const types={image:['png','jpg','jpeg','gif','webp','bmp','avif'],document:['md','txt','pdf','doc','docx','ppt','pptx','xls','xlsx','csv','html','json','hwp','hwpx'],log:['log','trx']}
const extension=f=>path.extname(f).slice(1).toLowerCase()
export const kindOf=f=>Object.keys(types).find(k=>types[k].includes(extension(f)))||'file'
export const hashFile=file=>{
  const h=createHash('sha256'),fd=fs.openSync(file,'r'),part=Buffer.alloc(1<<20)
  try{for(let n;(n=fs.readSync(fd,part,0,part.length,null))>0;)h.update(part.subarray(0,n))}finally{fs.closeSync(fd)}
  return h.digest('hex')
}
// The file a record names. A project that was moved still has it under its own .local.
export function resolve(root,ref){
  const at=ref.replaceAll('\\','/').search(/(^|\/)\.local\//)
  const tries=[...(root||path.isAbsolute(ref)?[path.resolve(root||'',ref)]:[]),...(root&&at>=0?[path.join(root,ref.slice(at))]:[])]
  return tries.find(f=>fs.statSync(f,{throwIfNoEntry:false})?.isFile())
}
// Files that a text names in the two folders where 3.x kept pictures and proof.
export function mentioned(text){
  const found=new Set()
  for(const m of String(text||'').matchAll(/\]\(([^)\n]*\.local[\\/](?:art|evidence)[\\/][^)\n]+)\)|((?:[A-Za-z]:)?[^\s"'`()<>[\]|,*]*\.local[\\/](?:art|evidence)[\\/][^\s"'`()<>[\]|,*]+)/g)){
    const ref=(m[1]||m[2]).trim().replace(/[.:;]+$/,'')
    if(/\.\w{1,8}$/.test(ref))found.add(ref)
  }
  return found
}
// One content is stored once under the name of its hash, as core/files.mjs does.
export function keep(folder,file){
  fs.mkdirSync(folder,{recursive:true})
  const tmp=path.join(folder,randomUUID()+'.tmp'),ext=extension(file)
  try{
    fs.copyFileSync(file,tmp,fs.constants.COPYFILE_EXCL)
    const hash=hashFile(tmp),stored=hash+(/^[a-z0-9]{1,8}$/.test(ext)?'.'+ext:'')
    if(!fs.existsSync(path.join(folder,stored)))fs.renameSync(tmp,path.join(folder,stored))
    return {stored,hash,size:fs.statSync(path.join(folder,stored)).size}
  }finally{fs.rmSync(tmp,{force:true})}
}
