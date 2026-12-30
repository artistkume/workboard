import {refuse} from './error.mjs'
import {olderRecords} from './place.mjs'
import {statusNames} from './schema.mjs'
import {table} from './settings.mjs'
import {dropped} from './rules.mjs'
import * as I from './items.mjs'
import * as R from './runs.mjs'
import * as K from './records.mjs'
import * as A from './asking.mjs'
import * as F from './files.mjs'
import * as Q from './query.mjs'
import * as P from './plans.mjs'

// Every operation with its help. An AI reads the help of the one it needs, the command line reads
// the types, and the panel calls the same names. types: s text, n number, b yes or no, j JSON,
// l a list (repeat the option or give JSON), i a task or group number.
const item=['i','작업이나 과제 번호'],files=['j','자료 목록 [{"location":"경로 또는 URL","title":"","purpose":"reference|result","keep":true}]']
const prepared=(b,x,purpose)=>x.files?{...x,files:(Array.isArray(x.files)?x.files:refuse('bad_value','files는 목록입니다.',{field:'files'})).map(f=>F.prepare(b,purpose&&f?{purpose,...f}:f))}:x
// Files that come with a result are results, and those are kept when their folder may go away.
const proof=(b,x)=>prepared(b,x,'result')
const fieldInput={
  title:['s','제목. 이것만으로 등록할 수 있다'],body:['s','목적과 범위'],criteria:['s','완료 기준'],priority:['n','-2부터 2. 큰 수가 먼저, 보통 0'],category:['s','종류나 과제 유형'],
  group:['i','소속 과제'],role:['s','맡을 역할. 자동 배정에 필요하다'],mode:['s','manual, auto, external, board. 비우면 과제나 프로젝트를 따른다'],effort:['s','이 작업의 추론 강도'],
  escalate:['s','해결하지 못한 문제를 받을 곳. user 또는 역할'],needs_screen:['b','화면을 써야 하는 작업'],approvals:['j','필요한 승인 [{"point":"start|action|complete","action":"이름"}]'],
  completion:['s','과제 완료 방식. explicit 직접, auto 작업이 다 끝나면'],due_at:['s','기한'],ack:['b','완료 후 사용자 확인 표시를 쓴다'],extra:['j','추가 속성']
}
const filters={type:['s','task 또는 group'],status:['l',Object.entries(statusNames).map(x=>x.join(' ')).join(', ')],open:['b','끝나지 않은 것만'],group:['i','소속 과제'],role:['l','역할'],category:['l','종류'],priority:['l','우선순위'],tag:['l','태그'],mode:['l','실행 방식'],owner:['s','담당 세션이나 모델'],text:['s','글'],
  by:['s','기간 기준. created, updated, finished'],from:['s','부터. 2026-01-01 또는 7d'],to:['s','까지'],unseen:['b','확인하지 않은 결과'],manualHold:['b','사용자가 재개할 것'],review:['b','답, 승인이나 판단이 필요한 것'],overdue:['b','기한이 지난 것']}
const paging={limit:['n','가져올 수. 최대 500'],offset:['n','건너뛸 수']}
const none=()=>({items:[],total:0})
const nothing=b=>({revision:0,project:{name:b.place.name,root:b.place.root,fresh:true,older:olderRecords(b.place)},counts:{},attention:{questions:[],approvals:[],held:[],unseen:[],overdue:[]},active:[],next:[],held:[],groups:[],groupLimit:{busy:0,max:null},done:[],schedules:[],sections:b.settings.get('sections'),uses:{automatic:false,paused:false,speed:'normal',away:false,roles:[],ai:false}})

export const operations={
  overview:{help:'현황판. 사용자가 볼 것, 진행, 다음 작업, 보류, 과제, 최근 완료를 요약한다',input:{},none:nothing,run:Q.overview},
  list:{help:'작업과 과제 목록. 조건을 함께 쓸 수 있다',input:{...filters,sort:['s','next, recent, finished, created, number'],waits:['b','기다리는 이유도. 기본 포함'],count:['b','전체 수도. 기본 포함'],...paging},none,run:Q.list},
  show:{help:'작업이나 과제 하나의 내용, 관계, 담당, 질문, 승인, 자료와 최근 이력',input:{item,history:['n','이력 개수. 기본 20']},none:()=>refuse('not_found','아직 기록이 없습니다.'),run:Q.show},
  search:{help:'작업, 기록, 질문, 승인, 자료 이름과 진행 이력에서 찾는다',input:{text:['s','찾을 글이나 번호'],kinds:['l','item, record, question, approval, file, event'],...paging},none:()=>({hits:[],more:false}),run:Q.search},
  history:{help:'이력. item을 비우면 프로젝트 전체',input:{item,kind:['s','종류'],before:['n','이 번호보다 앞'],after:['n','이 번호보다 뒤, 오래된 순'],limit:paging.limit,full:['b','긴 내용도 줄이지 않는다']},none:()=>[],run:Q.events},
  changes:{help:'어느 시점 뒤에 바뀐 작업 번호',input:{after:['n','앞서 받은 revision']},none:()=>({revision:0,items:[],kinds:[]}),run:Q.changes},
  stats:{help:'기간별 건수와 시간. 이력에서 계산한다',input:{days:['n','최근 며칠. 기본 30'],...filters},none:()=>({roles:[],stuck:[]}),run:Q.stats},

  begin:{help:'3.x 작업판의 기록을 옮기지 않고 빈 작업판을 만든다. 옛 기록은 그대로 둔다. 사용자만 할 수 있다',write:true,leave:true,input:{},run:()=>({status:'saved'})},
  add:{help:'작업이나 과제를 등록한다',write:true,prepare:prepared,input:{...fieldInput,type:['s','task 또는 group'],template:['s','업무 템플릿 이름'],needs:['l','선행 번호'],related:['l','관련 번호'],follows:['l','원본 번호. 후속 작업일 때'],tags:['l','태그'],files,source:['s','외부 출처'],source_key:['s','외부 식별자'],key:['s','같은 요청을 한 번만 처리할 이름']},run:I.add},
  edit:{help:'적은 항목만 바꾼다. base에 고치기 전 값을 주면 그사이 바뀐 항목을 덮어쓰지 않고 돌려준다',write:true,input:{item,set:['j','{"title":"새 제목"}. 항목은 add와 같다'],base:['j','고치기 전 값'],tags:['l','태그 전체를 바꾼다']},run:I.edit},
  bulk:{help:'여러 작업을 한 번에 바꾸거나 보류, 재개한다',write:true,input:{items:['l','번호'],set:['j','바꿀 항목'],action:['s','hold 또는 resume'],reason:['s','보류 사유']},run:I.editMany},
  link:{help:'작업 사이의 관계. needs로 이은 작업은 상대가 끝나야 시작한다',write:true,input:{item,to:['i','상대 번호'],kind:['s','needs, related, follows'],remove:['b','관계를 지운다']},run:I.link},
  start:{help:'이 작업을 내가 맡는다',write:true,input:{item,executor:['s','실행 주체 이름. 비우면 부른 쪽']},run:R.start},
  hold:{help:'보류한다. 담당은 그대로이고 실행 자리만 비운다',write:true,input:{item,reason:['s','사유'],until:['s','manual 직접 재개, ready 선행과 답과 승인이 갖춰지면, time 시각, event 외부 조건'],resume_at:['s','다시 시작할 시각'],needs:['l','기다릴 작업'],progress:['s','이어서 할 때 필요한 진행 지점']},run:I.hold},
  resume:{help:'보류한 작업을 다시 시작한다',write:true,input:{item},run:I.resume},
  complete:{help:'완료한다. 이미 남긴 기록은 다시 적지 않는다',write:true,prepare:proof,input:{item,summary:['s','결과 요약'],files},run:I.complete},
  cancel:{help:'필요 없어진 작업을 취소한다',write:true,input:{item,reason:['s','사유']},run:I.cancel},
  reopen:{help:'잘못 끝낸 작업을 사용자가 다시 연다',write:true,input:{item,reason:['s','사유']},run:I.reopen},
  acknowledge:{help:'사용자가 결과를 보았다고 표시한다. 승인이 아니다',write:true,input:{item},run:I.acknowledge},
  escalate:{help:'스스로 해결하지 못한 문제를 정해진 곳에 넘긴다',write:true,input:{item,problem:['s','확인한 원인과 남은 문제'],tried:['s','시도한 방법'],to:['s','정해 둔 곳과 다른 대상. user 또는 역할']},run:I.escalate},
  run:{help:'지금 실행. 우선순위와 다른 작업은 그대로 둔다',write:true,input:{item,full:['s','빈자리가 없을 때 next 다음 자리, extra 한도 안에서 추가'],cancel:['b','요청을 거둔다']},run:I.runNow},
  sync:{help:'외부 업무의 상태를 받아 표시한다. 같은 source와 key는 같은 작업이다',write:true,input:{source:['s','출처'],key:['s','출처의 식별자'],title:fieldInput.title,status:['s','waiting, active, held, done, canceled'],summary:['s','설명'],url:['s','원본 주소'],group:fieldInput.group,body:fieldInput.body,mode:['s','board 또는 external'],category:fieldInput.category},run:I.sync},

  record:{help:'결정, 발견, 원인, 해결, 인계 등을 남긴다. 고치지 않고 replaces로 새 기록을 잇는다',write:true,prepare:proof,input:{type:['s','decision, change, finding, cause, fix, warning, handover, result, memo'],item,items:['l','함께 관련된 작업'],title:['s','제목'],body:['s','내용'],replaces:['i','대체할 기록 번호'],files,key:['s','같은 요청을 한 번만 처리할 이름']},run:K.addRecord},
  records:{help:'기록 조회',input:{type:['s','유형'],item,text:['s','글'],current:['b','대체되지 않은 것만'],...paging},none:()=>[],run:K.records},
  ask:{help:'질문을 등록한다. required면 이 작업만 답을 기다린다',write:true,prepare:prepared,input:{item,title:['s','질문'],body:['s','설명'],choices:['l','선택지'],recommend:['n','추천 선택지 번호'],why:['s','추천 이유'],required:['b','답이 있어야 이어 갈 수 있음'],priority:['n','우선순위'],files,key:['s','같은 질문을 한 번만 등록할 이름']},run:(b,x)=>A.ask(b,x)},
  answer:{help:'질문에 답한다. 실행을 승인하지는 않는다',write:true,input:{question:['i','질문 번호'],choice:['n','선택지 번호'],text:['s','답']},run:A.answer},
  withdraw:{help:'필요 없어진 질문을 거둔다',write:true,input:{question:['i','질문 번호']},run:A.withdraw},
  'question.arrange':{help:'질문의 순서와 보관',write:true,input:{question:['i','질문 번호'],priority:['n','우선순위'],archived:['b','보관']},run:A.arrange},
  questions:{help:'질문 목록. 긴 설명은 줄이고 cut을 표시한다. number로 하나를 전부 읽는다',input:{number:['i','질문 번호'],status:['s','open, answered, withdrawn, all'],item,archived:['b','보관한 것도'],text:['s','글'],...paging},none:()=>[],run:Q.questions},
  'approval.request':{help:'행위 하나의 실행 승인을 요청한다. 대상이나 내용이 바뀌면 다시 요청한다',write:true,prepare:prepared,input:{item,point:['s','action. start와 complete는 작업판이 요청한다'],action:['s','행위. 예: 발송'],target:['s','대상'],content:['s','승인받을 내용 전체'],why:['s','이유'],files},run:A.requestApproval},
  'approval.decide':{help:'승인, 반려, 보류를 기록한다',write:true,input:{approval:['i','승인 요청 번호'],decision:['s','approved, rejected, held'],note:['s','의견'],quote:['s','대화에서 들은 사용자의 말. AI가 기록할 때']},run:A.decide},
  'approval.use':{help:'승인받은 행위를 실행하기 직전에 부른다. allowed가 true일 때만 실행한다. 승인 하나는 한 번만 쓴다',write:true,input:{approval:['i','승인 요청 번호'],item,action:['s','행위'],target:['s','대상'],content:['s','실제로 실행할 내용'],key:['s','이 실행을 구분할 이름']},run:A.use},
  'approval.result':{help:'승인을 쓴 실행의 결과를 적는다',write:true,input:{approval:['i','승인 요청 번호'],key:['s','실행 이름'],result:['s','결과']},run:A.used},
  approvals:{help:'승인 요청과 결정. 긴 내용은 줄이고 cut을 표시한다. number로 하나를 전부 읽는다',input:{number:['i','승인 요청 번호'],status:['s','open, pending, held, approved, rejected, replaced, all'],item,...paging},none:()=>[],run:Q.approvals},

  attach:{help:'자료를 연결한다. 원본은 그대로 두고 keep이면 지금 내용을 보관한다',write:true,prepare:F.prepare,input:{item,location:['s','경로, URL 또는 커밋'],title:['s','이름'],purpose:['s','reference 참고 또는 result 결과'],kind:['s','image, document, file, link, commit, log'],repo:['s','커밋의 저장소'],keep:['b','사본 보관'],data:['s','base64 내용']},run:F.attach},
  detach:{help:'자료 연결을 푼다. 원본은 지우지 않는다',write:true,input:{attachment:['s','자료 id']},run:F.detach},
  relink:{help:'사라진 원본의 새 위치를 연결한다',write:true,prepare:(b,x)=>({...x,file:F.prepare(b,{location:x.location})}),input:{attachment:['s','자료 id'],location:['s','새 위치']},run:F.relink},
  file:{help:'연결한 자료를 나눠 읽는다',plain:true,input:{attachment:['s','자료 id'],offset:['n','시작 위치'],length:['n','읽을 크기']},none:()=>refuse('not_found','자료가 없습니다.'),run:F.readFile},
  tags:{help:'태그와 쓰인 수',input:{text:['s','앞글자나 일부']},none:()=>[],run:F.tags},
  'tag.rename':{help:'태그 이름을 바꾼다. 있는 이름이면 합친다',write:true,input:{tag:['s','지금 이름'],to:['s','새 이름']},run:F.renameTag},

  templates:{help:'업무 템플릿 목록',input:{},none:()=>[],run:P.templates},
  'template.save':{help:'반복 업무의 기본값과 승인 조건을 저장한다',write:true,input:{name:['s','이름'],data:['j','add와 같은 항목'],remove:['b','지운다']},run:P.saveTemplate},
  schedules:{help:'예약 목록',input:{limit:paging.limit},none:()=>[],run:Q.schedules},
  'schedule.save':{help:'예약을 만들거나 바꾼다. 예약해도 필요한 승인은 그대로 받는다',write:true,input:{id:['s','바꿀 예약'],name:['s','이름'],job:['s','task, backup, verify, command. command는 작업을 만들지 않고 명령만 실행한다'],template:['j','시각마다 만들 작업. command는 {"role":"스크립트로 실행하는 역할"}'],item:['i','시각에 실행할 기존 작업'],rule:['j','{"at":"2026-01-31T09:00"}, {"every":분}, {"time":"09:00","days":[1]}, {"time":"09:00","date":1}'],missed:['s','놓쳤을 때 skip 건너뛰기, latest 최근 1회, all 전부, ask 확인'],enabled:['b','켜기'],host:['s','실행할 PC 이름. 비우면 자동 배정을 켠 PC']},run:P.saveSchedule},
  'schedule.stop':{help:'예약을 끈다. 작업은 남는다',write:true,input:{id:['s','예약']},run:P.dropSchedule},
  'schedule.missed':{help:'놓친 회차를 실행하거나 건너뛴다',write:true,input:{id:['s','예약'],due_at:['n','회차. 비우면 모두'],run:['b','실행한다']},run:P.settleMissed},

  settings:{help:'지금 적용되는 설정과 그 출처',plain:true,empty:true,input:{key:['s','하나만'],area:['s','work, approval, auto, ai, screen, notice, data']},run:(b,{key,area})=>key?{key,...b.settings.look(key),help:table[key]?.help}:b.settings.list(area)},
  'settings.set':{help:'설정을 바꾼다. value를 비우면 기본값으로 되돌린다',write:true,input:{key:['s','설정 이름'],value:['j','값'],here:['b','PC나 개인 설정을 이 프로젝트에만 적용']},run:setting},
  'settings.copy':{help:'다른 프로젝트의 설정을 골라 가져온다',write:true,input:{from:['s','다른 프로젝트 폴더'],keys:['l','설정 이름']},prepare:(b,x)=>({...x,values:otherSettings(b,x)}),run:(b,x)=>{for(const v of x.values)setting(b,v);return {status:'saved',keys:x.values.map(v=>v.key)}}},
  'settings.export':{help:'이 PC나 개인 설정을 다른 PC로 옮길 파일 내용으로 만든다',plain:true,empty:true,input:{scope:['s','pc 또는 personal'],keys:['l','설정 이름. 비우면 전부']},run:(b,x)=>b.settings.exportFile(['pc','personal'].includes(x.scope)?x.scope:refuse('bad_value','scope는 pc 또는 personal입니다.'),x.keys)},
  'settings.import':{help:'설정 파일과 지금 설정을 비교한다. take에 적은 것만 적용한다',write:x=>!!x.take?.length,plain:true,empty:true,input:{data:['j','settings.export의 결과'],take:['l','적용할 설정 이름']},run:(b,{data,take})=>{
    const diff=b.settings.compareFile(data)
    if(!take?.length)return diff
    const rows=diff.changes.filter(c=>take.includes(c.key)),bad=rows.find(c=>c.problem)
    if(bad)refuse('bad_value',bad.label+': '+bad.problem,{key:bad.key})
    const copy=b.settings.saveCopy(data.scope)
    for(const c of rows)setting(b,{key:c.key,value:c.next,here:c.here})
    return {status:'saved',keys:rows.map(c=>c.key),copy}
  }}
}
// Every way in checks the shape here, so the operations only judge what the values mean.
export function accept(name,op,input){
  if(!input||typeof input!=='object'||Array.isArray(input))refuse('bad_value','입력은 JSON 객체입니다.')
  const x={...input}
  for(const [k,v] of Object.entries(x)){
    const type=Object.hasOwn(op.input,k)?op.input[k][0]:op.open?undefined:refuse('bad_field',name+'에 없는 입력입니다: '+k,{field:k,allowed:Object.keys(op.input)})
    if(v===undefined||v===null)continue
    if(type==='l'&&!Array.isArray(v))x[k]=[v]
    if(type==='b'&&typeof v!=='boolean')refuse('bad_value',k+' 값은 true 또는 false입니다.',{field:k})
    if(type==='n'&&!Number.isFinite(v))refuse('bad_value',k+' 값은 수여야 합니다.',{field:k})
    if('si'.includes(type)&&!['string','number'].includes(typeof v))refuse('bad_value',k+' 값은 '+(type==='i'?'번호':'글')+'입니다.',{field:k})
  }
  return x
}
function setting(b,{key,value,here}){
  const row=b.settings.check(key,value,{here}),before=b.settings.look(key)
  if(b.actor.kind!=='user'){
    if(b.db.value('SELECT 1 FROM runs WHERE (session=? OR executor=?) AND ended_at IS NULL',b.actor.id??null,b.actor.name))refuse('not_allowed','작업을 맡은 담당은 설정을 바꿀 수 없습니다.')
    // Only the person may ask for less approval, or widen what may touch the screen.
    const fewer=key==='approvals'&&dropped(before.value,value||[]).length
    if(fewer||key==='approvals.viaChat'&&value||['screen','away','screenHours'].includes(key))refuse('not_allowed',row.label+' 설정은 사용자가 바꿉니다.',{key})
  }
  // The file of this PC is written last, so that a refused change leaves no trace in it.
  b.event('setting',undefined,key,row.scope==='personal'?{}:{before:before.value,after:value??null,here:!!here})
  b.settings.write(key,value,{here})
  if(key==='mode')I.leaveRequests(b)
  return {status:'saved',key,...b.settings.look(key)}
}
function otherSettings(b,{from,keys=[]}){
  const other=b.other(from)
  try{return keys.map(key=>({key,value:other.settings.get(key),here:table[key]?.scope!=='project'&&!!table[key]?.each}))}finally{other.close()}
}
