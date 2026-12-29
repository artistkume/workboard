import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {refuse} from './core/error.mjs'
import {home,writeFile} from './core/place.mjs'

// A preset is a handful of settings to begin with. Afterwards each one is changed by itself.
export const presets={
  tasks:{name:'개인 일감 관리',about:'작업, 과제, 검색과 기록. 다른 설정이 필요 없다',set:{mode:'manual'},sections:['attention','active','next','held','groups','done']},
  ai:{name:'AI 협업',about:'AI가 작업을 맡아 기록한다. 배정은 직접 한다',set:{mode:'manual',roles:[{key:'기획'},{key:'구현'},{key:'검증'}]},sections:['attention','active','next','held','groups','done']},
  development:{name:'개발 자동화',about:'역할별 자동 배정. 모델과 작업 폴더를 정한 뒤 자동 배정을 켠다',set:{mode:'auto',kinds:['조사','설계','구현','아트','검증'],roles:[{key:'구현 총괄'},{key:'구현'},{key:'아트'},{key:'검증'}]},sections:['attention','active','next','held','groups','schedules','done']},
  operations:{name:'업무 자동화',about:'예약과 승인, 실행 결과 관리',set:{mode:'auto',roles:[{key:'자동화'}]},sections:['attention','schedules','active','held','done','next']},
  dashboard:{name:'현황판',about:'다른 프로그램이 보낸 상태를 보여 준다',set:{mode:'board'},sections:['attention','active','held','done']}
}
const source=path.join(import.meta.dirname,'skills/orca-workboard/SKILL.md'),mark=/\n<!-- rkard-workboard ([0-9a-f]{64}) -->\n?$/
const hash=t=>createHash('sha256').update(t).digest('hex')
const signed=t=>t.trimEnd()+`\n\n<!-- rkard-workboard ${hash(t.trimEnd()+'\n')} -->\n`
// A file is ours while it still is what we wrote. One that somebody changed is never touched.
const ours=t=>{const m=mark.exec(t.replaceAll('\r\n','\n'));return !!m&&hash(t.replaceAll('\r\n','\n').slice(0,m.index).trimEnd()+'\n')===m[1]}
function places(board,where,agent){
  const base={home:process.env.WORKBOARD_USER||os.homedir(),project:board.place.root}[where]||refuse('bad_value','where는 home 또는 project입니다.')
  const kinds={claude:['.claude'],codex:['.agents'],all:['.claude','.agents']}[agent||'all']||refuse('bad_value','agent는 claude, codex, all 중 하나입니다.')
  return kinds.map(k=>path.join(base,k,'skills/orca-workboard/SKILL.md'))
}
const people=actor=>{if(actor.kind!=='user'&&actor.kind!=='ai')refuse('not_allowed','사용자나 사용자가 맡긴 AI만 설치합니다.')}
const input={where:['s','home 사용자 전체, project 이 프로젝트'],agent:['s','claude, codex, all']}
export const operations={
  presets:{help:'처음 설정할 때 고를 수 있는 구성',input:{},run:()=>Object.entries(presets).map(([key,p])=>({key,...p}))},
  'preset.apply':{help:'구성 하나의 설정값을 적용한다. 자동 배정은 켜지 않는다',input:{name:['s',Object.keys(presets).join(', ')]},run:(board,{name},actor)=>{
    const p=Object.hasOwn(presets,name||'')?presets[name]:refuse('bad_value','구성은 '+Object.keys(presets).join(', ')+' 중 하나입니다.')
    for(const [key,value] of Object.entries(p.set))board.call('settings.set',{key,value},actor)
    board.call('settings.set',{key:'sections',value:p.sections,here:true},actor)
    return {status:'saved',name:p.name}
  }},
  'skill.install':{help:'AI가 작업판을 찾아 쓰도록 짧은 안내를 설치하거나 새 버전으로 바꾼다',input,run:(board,{where,agent},actor)=>{
    people(actor)
    const text=signed(fs.readFileSync(source,'utf8').replaceAll('\r\n','\n')),result=[]
    for(const file of places(board,where,agent)){
      const old=fs.existsSync(file)?fs.readFileSync(file,'utf8'):undefined
      if(old!==undefined&&!ours(old)){result.push({file,status:'kept',message:'직접 고친 파일이라 그대로 두었습니다.'});continue}
      if(old!==text)writeFile(file,text)
      result.push({file,status:old===text?'already':old===undefined?'installed':'updated'})
    }
    return {status:'saved',files:result}
  }},
  'skill.remove':{help:'작업판이 설치한 안내를 지운다. 고친 파일은 남긴다',input,run:(board,{where,agent},actor)=>{
    people(actor)
    return {status:'saved',files:places(board,where,agent).filter(f=>fs.existsSync(f)).map(file=>{
      if(!ours(fs.readFileSync(file,'utf8')))return {file,status:'kept'}
      fs.unlinkSync(file)
      try{fs.rmdirSync(path.dirname(file))}catch{}
      return {file,status:'removed'}
    })}
  }},
  uninstall:{help:'플러그인을 지우기 전에 작업판이 만든 연결 파일과 사용자 안내를 정리한다. 프로젝트 자료, 설정과 백업은 남는다',input:{},run:(board,_,actor)=>{
    if(actor.kind!=='user')refuse('not_allowed','제거는 사용자가 합니다.')
    const had=['board.mjs','migrate.mjs'].map(f=>path.join(home(),f)).filter(f=>fs.existsSync(f)&&fs.readFileSync(f,'utf8').startsWith('// Written by Rkard-workboard'))
    for(const f of had)fs.unlinkSync(f)
    return {status:'removed',files:[...had.map(file=>({file,status:'removed'})),...operations['skill.remove'].run(board,{where:'home'},actor).files],kept:[home(),board.place.data]}
  }}
}
