import fs from 'node:fs'

// Tells when somebody, in any process, changed a file. The system reports it, so nothing is read
// while nothing changes. Reports that come together are told once.
export function watchFolder(folder,names,tell,{wait=60}={}){
  let timer,watcher,stopped=false
  const soon=()=>{timer??=setTimeout(()=>{timer=undefined;if(!stopped)tell()},wait)}
  const begin=()=>{
    if(stopped||watcher)return
    try{
      watcher=fs.watch(folder,{persistent:false},(_,file)=>{if(!file||names.some(n=>String(file).startsWith(n)))soon()})
      // The folder went away or the system gave up. Look once and wait to be told to try again.
      watcher.on('error',()=>{watcher?.close();watcher=undefined;soon()})
    }catch{watcher=undefined}
  }
  begin()
  return {again(){begin();return !!watcher},on:()=>!!watcher,stop(){stopped=true;clearTimeout(timer);watcher?.close()}}
}
export const dataFiles=['.changed']
