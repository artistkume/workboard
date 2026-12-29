import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {home,writeFile} from '../core/place.mjs'

// Paths that stay the same wherever the plugin is installed and whatever its version is.
const here=path.join(import.meta.dirname,'..')
export function installLaunchers(){
  installLauncher('board.mjs',path.join(here,'board.mjs'))
  installLauncher('migrate.mjs',path.join(here,'migrate/run.mjs'))
}
export function installLauncher(name,target){
  const file=path.join(home(),name),text=`// Written by Rkard-workboard when its plugin starts.
import fs from 'node:fs'
const target=${JSON.stringify(target)}
if(!fs.existsSync(target)){
  console.error('설치된 작업판을 찾지 못했습니다. Orca에서 작업판 플러그인을 켠 뒤 다시 실행하세요.')
  process.exit(1)
}
process.argv[1]=target
await import(${JSON.stringify(pathToFileURL(target).href)})
`
  if(fs.existsSync(file)&&fs.readFileSync(file,'utf8')===text)return
  writeFile(file,text)
}
