import fs from 'node:fs'
import path from 'node:path'
import {refuse} from './error.mjs'
import {changeJson,home,readJson,writeFile} from './place.mjs'
import {modes} from './schema.mjs'

// Every setting, once. scope says who owns the value and where it is kept:
//   project   in the project database, shared by everyone who works on it
//   pc        in ~/.rkard-workboard/pc.json, for this PC. each:true may also be set for one project here
//   personal  in ~/.rkard-workboard/personal.json
// The panel, the commands and an AI all read and write through this table.
const text=(max=200)=>v=>typeof v==='string'&&v.length<=max&&!v.includes('\0')
const int=(a,b)=>v=>Number.isInteger(v)&&v>=a&&v<=b
const maybe=fn=>v=>v===null||fn(v)
const one=(...a)=>v=>a.includes(v)
const bool=v=>typeof v==='boolean'
const map=(key,fn)=>v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.entries(v).every(([k,x])=>key.test(k)&&fn(x))
const listOf=(fn,max=100)=>v=>Array.isArray(v)&&v.length<=max&&v.every(fn)
const only=(v,keys)=>Object.keys(v).every(k=>keys.includes(k))
export const roleKey=/^[\p{L}\p{N}][\p{L}\p{N}_ .-]{0,39}$/u
const uniqueKeys=v=>new Set(v.map(x=>x.key)).size===v.length
export const requirement=v=>v&&typeof v==='object'&&only(v,['point','action'])&&['start','action','complete'].includes(v.point)&&
  (v.point==='action'?text(100)(v.action)&&!!v.action?.trim():v.action===undefined)
const clock=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const folder=v=>typeof v==='string'&&path.isAbsolute(v)&&v.length<500
const amount=map(roleKey,int(0,32))

export const table={
  'mode':{scope:'project',area:'work',label:'기본 실행 방식',default:'manual',ok:one(...modes),help:'작업에 따로 정하지 않았을 때 쓴다. manual 직접, auto 자동 배정, external 외부 자동화, board 현황 표시만'},
  'roles':{scope:'project',area:'work',label:'역할',default:[],ok:v=>listOf(x=>x&&only(x,['key','about'])&&roleKey.test(x.key)&&(x.about===undefined||text(300)(x.about)),30)(v)&&uniqueKeys(v),help:'[{"key":"구현","about":"맡는 일"}]. 실행 방법은 PC 설정 executors에 둔다'},
  'kinds':{scope:'project',area:'work',label:'작업 종류',default:[],ok:listOf(text(40),40),help:'분류와 검색에만 쓴다'},
  'categories':{scope:'project',area:'work',label:'과제 유형',default:[],ok:listOf(text(40),40),help:'분류와 검색에만 쓴다'},
  'maxGroups':{scope:'project',area:'work',label:'동시에 진행할 과제 수',default:null,ok:maybe(int(1,100)),help:'null이면 제한하지 않는다. 보류한 과제와 사용자 확인만 남은 과제는 세지 않는다'},
  'escalate':{scope:'project',area:'work',label:'해결하지 못한 문제를 받을 곳',default:'user',ok:v=>v==='user'||roleKey.test(v),help:'user 또는 역할 이름. 작업마다 따로 정할 수 있다'},
  'approvals':{scope:'project',area:'approval',label:'모든 작업에 필요한 승인',default:[],ok:listOf(requirement,20),guard:true,help:'[{"point":"start"},{"point":"action","action":"발송"},{"point":"complete"}]'},
  'approvals.viaChat':{scope:'project',area:'approval',label:'대화에서 들은 승인을 AI가 기록',default:false,ok:bool,guard:true,help:'켜면 작업을 배정받지 않은 AI가 사용자의 말을 인용해 승인을 기록할 수 있다'},
  'longHold':{scope:'project',area:'notice',label:'오래 기다린 작업을 알릴 날수',default:null,ok:maybe(int(1,365)),help:'null이면 알리지 않는다'},
  'backup':{scope:'project',area:'data',label:'백업 보관',default:{regular:7,before:3},ok:v=>v&&only(v,['regular','before'])&&int(1,365)(v.regular)&&int(1,100)(v.before),help:'종류마다 남길 최근 개수. 직접 만든 백업은 지우지 않는다'},
  'instructions':{scope:'project',area:'work',label:'담당에게 알려 줄 문서',default:[],ok:listOf(text(300),20),help:'위임문에 경로만 넣는다. 예: ["docs/workflow.md"]'},

  'automatic':{scope:'pc',each:true,area:'auto',label:'자동 배정',default:false,ok:bool,help:'이 PC에서 자동 배정과 예약 실행을 켠다'},
  'paused':{scope:'pc',each:true,area:'auto',label:'자동 배정 일시 중지',default:false,ok:bool,help:'새 자동 배정만 멈춘다. 지금 실행은 계속 쓸 수 있다'},
  'executors':{scope:'pc',each:true,area:'auto',label:'역할별 실행 방법',default:{},ok:map(roleKey,v=>executor(v)),help:'{"구현":{"use":"ai","policy":"priority","models":["claude/..."],"effort":{"claude/...":"high"},"folder":"fixed","folders":["C:/..."],"max":4}}. use는 ai 또는 script'},
  'speed':{scope:'pc',each:true,area:'auto',label:'작업 속도',default:'normal',ok:one('slow','normal','fast','custom'),help:'speeds에서 역할별 실행 수를 한꺼번에 고른다'},
  'speeds':{scope:'pc',each:true,area:'auto',label:'속도별 실행 수',default:{slow:{'*':1},normal:{'*':2},fast:{'*':4},custom:{'*':1}},ok:v=>v&&only(v,['slow','normal','fast','custom'])&&['slow','normal','fast','custom'].every(k=>v[k]&&Object.entries(v[k]).every(([r,n])=>(r==='*'||roleKey.test(r))&&int(0,32)(n))),help:'{"normal":{"구현":2,"*":1}}. *는 따로 적지 않은 역할'},
  'awaySpeed':{scope:'pc',area:'auto',label:'자리를 비운 동안의 속도',default:null,ok:maybe(one('slow','normal','fast','custom')),help:'null이면 바꾸지 않는다'},
  'away':{scope:'pc',area:'screen',label:'자리 비움',default:false,ok:bool,momentary:true,help:'사용자가 직접 켜고 끈다'},
  'whenFull':{scope:'pc',each:true,area:'auto',label:'빈자리가 없을 때 지금 실행',default:'next',ok:one('next','extra'),help:'next 다음 빈자리, extra 전체 한도 안에서 추가 실행'},
  'limit':{scope:'pc',area:'auto',label:'이 PC의 전체 동시 실행 수',default:8,ok:int(1,64),help:'모든 프로젝트를 합한 수'},
  'limitHere':{scope:'pc',each:true,area:'auto',label:'프로젝트의 동시 실행 수',default:null,ok:maybe(int(1,64)),help:'null이면 PC 전체 수만 지킨다'},
  'checkMinutes':{scope:'pc',area:'auto',label:'배정한 세션의 생존 확인 간격',default:10,ok:int(2,120),help:'종료 알림이 오지 않을 때를 대비한다. 배정 중인 세션이 있을 때만 확인한다'},

  'models':{scope:'pc',each:true,area:'ai',label:'기본 모델 순서',default:[],ok:listOf(text(128),20),help:'역할에 모델을 적지 않았을 때 쓴다'},
  'policy':{scope:'pc',each:true,area:'ai',label:'기본 모델 선택 정책',default:'priority',ok:one('fixed','priority','balance'),help:'fixed 고정, priority 순서대로, balance 여유가 많은 것'},
  'quotas':{scope:'pc',area:'ai',label:'한도 그룹별 사용량 배분',default:{},ok:map(/^[a-z][\w-]{0,39}$/i,v=>v&&only(v,['spread','reserve','over','left'])&&(v.spread===undefined||bool(v.spread))&&(v.reserve===undefined||int(0,100)(v.reserve))&&(v.over===undefined||one('stop','prefer')(v.over))&&(v.left===undefined||int(0,100)(v.left))),help:'{"claude":{"spread":true,"reserve":10,"over":"stop"}}. over는 stop 새 배정 중단, prefer 다른 모델 우선. left는 조회할 수 없는 모델의 남은 비율'},
  'resetSoon':{scope:'pc',area:'ai',label:'초기화가 임박했다고 볼 분',default:60,ok:int(5,600),help:'우선순위 정책에서 이 시간 안이면 넘기지 않고 기다린다'},
  'accelerate':{scope:'pc',area:'ai',label:'초기화 직전 자동 가속',default:false,ok:bool,help:'초기화가 임박하고 40% 넘게 남으면 fast의 실행 수를 쓴다'},

  'screen':{scope:'pc',each:true,strict:true,area:'screen',label:'화면 사용',default:'allowed-only',ok:one('never','allowed-only','hours','always'),help:'never 금지, allowed-only 자리를 비웠다고 표시한 동안만, hours 정한 시간, always 항상'},
  'screenHours':{scope:'pc',area:'screen',label:'화면을 쓸 시간',default:{from:'01:00',to:'07:00'},ok:v=>v&&only(v,['from','to'])&&clock(v.from)&&clock(v.to),help:'screen이 hours일 때 쓴다'},
  'backupFolder':{scope:'pc',each:true,area:'data',label:'백업 폴더',default:null,ok:maybe(folder),help:'null이면 ~/.rkard-workboard/backups'},
  'diagnose':{scope:'pc',area:'data',label:'상세 진단',default:false,ok:bool,momentary:true,help:'켠 동안에만 배정과 모델 선택의 판단 과정을 이력에 남긴다'},

  'sections':{scope:'personal',each:true,area:'screen',label:'현황판 순서',default:['attention','active','next','held','groups','schedules','done'],ok:v=>listOf(one('attention','active','next','shown','held','groups','schedules','done'),8)(v)&&new Set(v).size===v.length,help:'적지 않은 영역은 숨긴다. shown을 적으면 현황 표시만 하는 작업 중 시작 전인 것이 next에서 빠져 그곳에 나온다'},
  'notify':{scope:'personal',area:'notice',label:'선택 알림',default:{group:false,schedule:false,requested:false,system:false},ok:v=>v&&only(v,['group','schedule','requested','system'])&&Object.values(v).every(bool),help:'group 과제 완료, schedule 예약 결과, requested 직접 실행한 작업 완료, system Orca 바탕화면 알림도 사용'},
  'watch':{scope:'personal',each:true,area:'notice',label:'완료를 알릴 작업',default:[],ok:listOf(int(1,1e9),500),help:'작업 번호'},
  'views':{scope:'personal',each:true,area:'screen',label:'저장한 보기',default:[],ok:listOf(v=>v&&only(v,['name','filter','favorite'])&&text(60)(v.name)&&!!v.name&&v.filter&&typeof v.filter==='object',100),help:'[{"name":"검토할 일","filter":{"status":["held"]},"favorite":true}]'}
}
export const areas={work:'작업과 자동화',approval:'승인',auto:'실행 환경',ai:'AI 모델',screen:'화면',notice:'알림',data:'백업과 진단'}
export const scopes={project:'프로젝트',pc:'이 PC',personal:'개인'}
function executor(v){
  if(!v||typeof v!=='object'||!only(v,['use','policy','models','effort','folder','folders','max','command','timeout','screen']))return false
  return ['ai','script'].includes(v.use)&&(v.policy===undefined||one('fixed','priority','balance')(v.policy))&&
    (v.models===undefined||listOf(text(128),20)(v.models))&&(v.effort===undefined||map(/^[\w./:-]{3,128}$/,text(20))(v.effort))&&
    (v.folder===undefined||one('base','new','fixed')(v.folder))&&(v.folders===undefined||listOf(folder,32)(v.folders))&&
    (v.max===undefined||int(0,32)(v.max))&&(v.timeout===undefined||int(1,1440)(v.timeout))&&
    (v.use!=='script'||listOf(text(2000),50)(v.command)&&v.command.length>0)&&(v.folder!=='fixed'||v.folders?.length>0)
}
// Folders and programs an imported value names that this PC does not have.
function lacking(value){
  const missing=[],look=v=>{if(typeof v==='string'){if(path.isAbsolute(v)&&!fs.existsSync(v))missing.push(v)}else if(v&&typeof v==='object')Object.values(v).forEach(look)}
  look(value)
  return missing.length?{missing}:{}
}
const order=['never','allowed-only','hours','always']
const pcFile=()=>path.join(home(),'pc.json'),personalFile=()=>path.join(home(),'personal.json')
const fileOf=scope=>scope==='pc'?pcFile():personalFile()

export class Settings{
  #seen=new Map()
  constructor(db,project){this.db=db;this.project=project}
  #file(scope){return readJson(fileOf(scope))}
  // The value in force and where it came from.
  look(key){
    const row=table[key]
    if(!row)refuse('no_setting','없는 설정입니다: '+key,{key})
    if(row.scope==='project'){
      const v=this.db()?.value('SELECT value FROM settings WHERE key=?',key)
      return v===undefined?{value:row.default,from:'default'}:{value:JSON.parse(v),from:'project'}
    }
    const all=this.#file(row.scope),common=all.common?.[key],own=row.each?all.projects?.[this.project()]?.[key]:undefined
    if(own===undefined)return common===undefined?{value:row.default,from:'default'}:{value:common,from:row.scope}
    // A project may only be stricter about the screen than the PC is.
    if(row.strict){
      const base=common??row.default
      if(order.indexOf(own)>order.indexOf(base))return {value:base,from:row.scope}
    }
    return {value:own,from:row.scope+'-project'}
  }
  get(key){return this.look(key).value}
  list(area){
    return Object.entries(table).filter(([,r])=>!area||r.area===area).map(([key,r])=>({key,area:r.area,scope:r.scope,scopeName:scopes[r.scope],each:!!r.each,label:r.label,help:r.help,default:r.default,...this.look(key)}))
  }
  // here:true sets a PC or personal value for this project only.
  check(key,value,{here=false}={}){
    const row=table[key]
    if(!row)refuse('no_setting','없는 설정입니다: '+key,{key})
    if(here&&!row.each)refuse('bad_scope',row.label+' 설정은 프로젝트별로 나눌 수 없습니다.',{key})
    if(value!==undefined&&!row.ok(value))refuse('bad_value',row.label+' 값을 확인하세요. '+row.help,{key})
    if(row.strict&&here&&value!==undefined){
      const base=this.#file('pc').common?.[key]??row.default
      if(order.indexOf(value)>order.indexOf(base))refuse('looser','PC에서 정한 화면 사용 제한보다 넓힐 수 없습니다.',{key,limit:base})
    }
    return row
  }
  // Undefined puts the default back. Returns what it was.
  write(key,value,{here=false,project=this.project()}={}){
    const row=this.check(key,value,{here}),before=this.look(key)
    if(row.scope==='project'){
      if(value===undefined)this.db().run('DELETE FROM settings WHERE key=?',key)
      else this.db().run('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,JSON.stringify(value))
      return before
    }
    changeJson(fileOf(row.scope),all=>{
      all.format=1
      const at=here?((all.projects??={})[project]??={}):(all.common??={})
      if(value===undefined)delete at[key]
      else at[key]=value
      all.history=[...(all.history||[]),{at:Date.now(),key,...(here?{project}:{}),before:before.value,after:value??null}].slice(-200)
    })
    return before
  }
  // What another PC may take. Permission to use the screen and other states of the moment stay.
  exportFile(scope,keys){
    const all=this.#file(scope),pick=o=>Object.fromEntries(Object.entries(o||{}).filter(([k])=>table[k]?.scope===scope&&!table[k].momentary&&(!keys||keys.includes(k))))
    return {format:'rkard-workboard-settings',version:1,scope,common:pick(all.common),here:pick(all.projects?.[this.project()])}
  }
  // Compares first. Nothing is written until the caller names the settings to take.
  compareFile(data){
    if(data?.format!=='rkard-workboard-settings'||!['pc','personal'].includes(data.scope))refuse('bad_file','작업판 설정 파일이 아닙니다.')
    const rows=[]
    for(const [part,here] of [['common',false],['here',true]])for(const [key,value] of Object.entries(data[part]||{})){
      const row=table[key],all=this.#file(data.scope),now=(here?all.projects?.[this.project()]:all.common)?.[key]
      const problem=!row||row.scope!==data.scope?'이 버전에 없는 설정':!row.ok(value)?'지원하지 않는 값':''
      if(JSON.stringify(now)!==JSON.stringify(value))rows.push({key,here,label:row?.label||key,now:now??null,next:value,...(problem?{problem}:lacking(value))})
    }
    return {scope:data.scope,changes:rows}
  }
  saveCopy(scope){
    const file=path.join(home(),'copies',scope+'-'+Date.now()+'.json')
    writeFile(file,JSON.stringify(this.#file(scope),null,2)+'\n')
    return file
  }
}
