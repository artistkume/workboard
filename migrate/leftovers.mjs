import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// What 3.x put outside its records and 4.x does not use. It is only named here: a hook or a guide may
// hold something of the project as well, so whoever moves the project looks and removes it.
const read=f=>{try{return fs.readFileSync(f,'utf8')}catch{return ''}}
export function leftovers(root,user=process.env.WORKBOARD_USER||os.homedir()){
  const list=[],say=(file,what)=>list.push({file,what})
  for(const [name,mark] of [['commit-msg','# Rkard-workboard commit check'],['pre-push','# Rkard-workboard merge check']]){
    const file=path.join(root,'.git/hooks',name)
    if(read(file).includes(mark))say(file,'3.x가 설치한 훅입니다. 4.x에는 이 검사가 없어 커밋이나 푸시가 막힐 수 있으니 지우세요.')
  }
  for(const base of [root,user])for(const kind of ['.claude','.agents','.codex']){
    const setup=path.join(base,kind,'skills/orca-workboard-setup'),use=path.join(base,kind,'skills/orca-workboard/SKILL.md'),text=read(use)
    if(/Rkard-workboard/.test(read(path.join(setup,'SKILL.md'))))say(setup,'3.x 설정용 AI 스킬입니다. 4.x에 없는 명령을 안내하므로 폴더째 지우세요.')
    if(text&&!text.includes('<!-- rkard-workboard '))say(use,'3.x 스킬입니다. 지운 뒤 필요하면 skill.install로 새 안내를 설치하세요.')
  }
  for(const name of ['AGENTS.md','CLAUDE.md'])if(/board\.mjs/.test(read(path.join(root,name))))say(path.join(root,name),'작업판 명령이 적혀 있습니다. 4.x의 기능 이름과 맞는지 확인하세요.')
  return list
}
