import fs from 'node:fs'
import path from 'node:path'
import {parseArgs} from 'node:util'
import {Database} from '../core/db.mjs'
import {convert} from './convert.mjs'
import {fingerprint,read,same,stop} from './source.mjs'
import {refuseExisting,summary,target,write} from './write.mjs'
import {check} from './check.mjs'
import {screen} from './report.mjs'
import {leftovers} from './leftovers.mjs'

// node ~/.rkard-workboard/migrate.mjs plan|apply|verify [--from <3.x>] [--to <project>] [--json]
const help=`작업판 3.x 자료를 4.x로 옮깁니다. 원본은 바꾸지 않습니다.
  node ~/.rkard-workboard/migrate.mjs plan     쓰지 않고 옮길 것과 정리할 것을 보여 줍니다
  node ~/.rkard-workboard/migrate.mjs apply    새 작업판을 만들고 대조한 뒤 놓습니다
  node ~/.rkard-workboard/migrate.mjs verify   옮긴 결과를 원본과 다시 대조합니다
--from <원본>  비우면 지금 폴더   --to <프로젝트 폴더>  비우면 원본 폴더
원본: 프로젝트 폴더, 3.x data 폴더, board.sqlite, board.json, HANDOFF.md, GitHub 백업의 tasks.json이나 그 폴더
--json 결과를 JSON으로 출력합니다. 자세한 내용은 docs/migration.md에 있습니다.`

const commands={
  plan({from,to}){
    const place=target(to)
    refuseExisting(place)
    const raw=read(from)
    return {status:'planned',...summary(raw,convert(raw),undefined,place),leftovers:leftovers(place.root)}
  },
  apply({from,to}){
    const place=target(to)
    refuseExisting(place)
    const raw=read(from)
    return {status:'migrated',...write(raw,convert(raw),place),leftovers:leftovers(place.root)}
  },
  verify({from,to}){
    const place=target(to),file=path.join(place.data,'migration/report.json')
    if(!fs.existsSync(place.file)||!fs.existsSync(file))stop('이 프로젝트에는 이전한 기록이 없습니다.')
    const raw=read(from),report=JSON.parse(fs.readFileSync(file,'utf8')),db=new Database(place,{readOnly:true})
    let problems
    try{problems=check(raw,db,place)}finally{db.close()}
    if(!same(report.source.files,raw.before.files))problems.unshift('원본이 이전한 뒤 바뀌었거나 다른 원본입니다.')
    if(!same(raw.before,fingerprint(raw.at)))stop('대조하는 동안 원본이 바뀌었습니다. 다시 실행하세요.')
    return {status:problems.length?'different':'verified',problems}
  }
}
const shown={planned:r=>screen(r)+'\n\n아무것도 쓰지 않았습니다. 옮기려면 plan 대신 apply를 쓰세요.',migrated:r=>screen(r)+'\n\n옮겼습니다. 결과 보고서: '+path.join(r.target,'migration','report.md'),
  verified:()=>'원본과 일치합니다.',different:r=>'원본과 다른 점 '+r.problems.length+'개\n'+r.problems.slice(0,50).join('\n')}
try{
  const {values,positionals:[name]}=parseArgs({allowPositionals:true,options:{from:{type:'string'},to:{type:'string'},json:{type:'boolean'},help:{type:'boolean'}}})
  if(values.help||!name)console.log(help)
  else{
    if(!Object.hasOwn(commands,name))stop('plan, apply, verify 중 하나를 쓰세요.')
    values.from??=process.cwd();values.to??=values.from
    const result=commands[name](values)
    console.log(values.json?JSON.stringify(result):shown[result.status](result))
    if(result.status==='different')process.exitCode=1
  }
}catch(err){
  console.error(err.message)
  process.exitCode=1
}
