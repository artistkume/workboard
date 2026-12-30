'use strict'
// One task or group with everything that belongs to it, changed where it is read.
pages.card={
  title:r=>'#'+r.item,
  async load(r,p){
    const [x,tasks,plans]=await Promise.all([call('show',{item:r.item,history:20},p),
      call('list',{group:r.item,limit:PAGE,offset:r.at||0,sort:'number'},p).catch(err=>{if(err===STALE)throw err;return null}),
      p.over?.uses.automatic||p.over?.schedules.length?call('schedules',{limit:200},p):[],loadGroups(p),p.tags?null:call('tags',{},p).then(t=>{p.tags=t})])
    return {x,tasks:x.type==='group'?tasks:null,plans:plans.filter(s=>s.item===x.number)}
  },
  // Its own changes, and those of what it waits for or holds.
  touches:(c,{x})=>c.items.includes(x.number)||c.kinds.includes('setting')||[...x.links.map(l=>l.number),...x.waits.map(w=>w.item),x.group?.number].some(n=>n&&c.items.includes(n)),
  draw(d,r){
    if(!d)return null
    const run=d.x.runs.find(q=>!q.ended_at),x={...d.x,run_status:run?.status,executor:run?.executor,origin:run?.origin,session:run?.session,model:run?.model},group=x.type==='group',end=closed(x),n=x.number,s=standing(x)
    const open=x.questions.filter(q=>q.status==='open'),asks=x.asked.filter(a=>['pending','held'].includes(a.status))
    const past=[...x.questions.filter(q=>q.status!=='open'),...x.asked.filter(a=>!['pending','held'].includes(a.status))]
    return h('article.card',{},
      h('div.cardhead',{},x.group&&h('button.inline.of',{type:'button',onclick:()=>go({view:'card',item:x.group.number})},icon('group'),x.group.title),
        end?h('h2.cardtitle',{},x.title):titleField(x),clashView(x,'title'),
        h('div.meta.big',{},h('span.glyph.'+x.status+(s.need?'.need':''),{},icon(s.ico)),h('span.word',{},s.word),x.role&&role(x.role),
          x.status==='active'?time(run?.started_at||x.started_at,'span'):end?time(x.finished_at,'ago'):time(x.created_at,'ago','등록 '))),
      group&&progress(x.progress),
      group&&x.progress.finishable&&x.status!=='done'&&h('p.note',{},'소속 작업이 모두 끝났습니다. 결과를 확인하고 과제를 완료하세요.'),
      (x.waits.length>0||x.hold_reason||x.request)&&h('div.why'+(s.need?'.need':''),{},h('strong',{},s.need?'확인이 필요합니다':x.request?'실행을 기다립니다':'기다리는 중'),
        x.hold_reason&&h('p',{},x.hold_reason),x.request&&h('p',{},'빈자리가 나면 시작합니다.'),
        x.waits.length>0&&h('ul',{},x.waits.filter(w=>w.text!==x.hold_reason).map(w=>h('li',{},waitLink(w))))),
      actions({...x,acked_at:x.acked_at}),
      run&&holder(x,run),
      [...open.map(q=>questionCard(q,{inCard:true})),...asks.map(a=>approvalCard(a,{inCard:true}))],
      x.summary&&h('div.words',{},h('h3',{},end?x.status==='done'?'결과':'취소 사유':'결과 초안'),prose(x.summary)),
      longField(x,'body',end),longField(x,'criteria',end),
      d.tasks&&section('tasks','소속 작업',d.tasks.total,[!end&&quickAdd(n,'이 과제에 할 일을 적고 Enter'),rows(d.tasks.items,{inGroup:true}),pager(r.at||0,d.tasks.items.length,d.tasks.total,at=>go({view:'card',item:n,at},{replace:true}))]),
      filesPart(x),
      fold('basic','기본 정보',()=>basics(x,end),{open:true}),
      !group&&!end&&fold('conditions','실행 조건',()=>conditions(x,d.plans),{open:false}),
      fold('links',group?'선행과 관련 작업':'작업 관계',()=>linksPart(x,end),{open:x.links.length>0,count:x.links.length||undefined}),
      past.length>0&&fold('asked','지난 질문과 승인',()=>past.map(q=>q.point?approvalCard(q,{inCard:true}):questionCard(q,{inCard:true})),{count:past.length}),
      x.runs.length>0&&fold('runs','담당과 실행 기록',()=>x.runs.map(q=>runRow(x,q)),{count:x.runs.length}),
      fold('times','시간',()=>timesPart(x)),
      fold('history','이력',()=>historyPart(x),{open:false}),
      h('div.actions.last',{},button('후속 작업',()=>go({view:'new',follows:n,group:x.group?.number})),!group&&button('템플릿으로 저장',()=>{P.form={item:n,kind:'template'};draw()}),button('내보내기',()=>exportItems([n])),button('번호 복사',()=>copy('#'+n))),
      P.form?.item===n&&P.form.kind==='template'&&templateForm(x))
  }
}
const sessionButton=(x,q)=>{const [show,showing]=openSession(x);return hasChat(q)&&button('담당 세션 열기',show,{ico:'open',busy:showing})}
const model=q=>[q.model?.split('/').at(-1)||who(q.executor),q.effort].filter(Boolean).join(' ')
const holder=(x,q)=>h('div.holder',{},h('span',{},h('b',{},'담당 '),model(q),q.status==='waiting'?' (자리를 비우고 기다림)':''),sessionButton(x,q),q.reason&&small(q.reason),releaseButton(x),
  worker(x)==='내가'&&startable(x)&&small('내가 맡은 동안에는 AI 채팅이 열리지 않습니다. 역할에 정한 AI나 스크립트에 맡기려면 담당을 해제한 뒤 지금 실행을 누르세요.'))
const releaseButton=x=>sure('release:'+x.number,'담당 해제',(worker(x)==='내가'?'':'담당이 이어갈 수 없을 때만 풉니다. ')+'기록은 남고 작업은 보류됩니다.',()=>act('assign.release',{item:x.number},{id:'release',done:'담당을 풀고 보류했습니다. 재개하면 새 담당이 맡을 수 있습니다.'}))
const outcomes={done:'완료',failed:'실패',lost:'세션이 사라짐',canceled:'취소',stopped:'중단',handed_over:'인계',returned:'담당 해제'}
const runRow=(x,q)=>h('div.record',{},h('div.meta',{},h('b',{},model(q)),q.role&&role(q.role),h('span',{},{auto:'자동 배정',now:'지금 실행',manual:'직접',external:'외부'}[q.origin]||q.origin),q.ended_at&&h('span',{},outcomes[q.outcome]||q.outcome||'끝남')),
  small(when(q.started_at)+(q.ended_at?' ~ '+when(q.ended_at)+', '+span(q.ended_at-q.started_at):' 부터')),q.reason&&small(q.reason),q.folder&&small(q.folder),!q.ended_at&&sessionButton(x,q))

// Long words are read first and written on request. The draft stays until it is saved or let go.
function longField(x,field,end){
  const key='edit:'+x.number+':'+field,editing=!!P.drafts[key]||P.writing===key,label=fieldNames[field],id='edit:'+x.number+':'+field
  if(P.drafts['clash:'+x.number+':'+field])return clashView(x,field)
  if(!editing)return h('div.words',{key:'words:'+field},h('div.parthead',{},h('h3',{},label),h('span.push'),!end&&tool(label+' 수정','edit',()=>{P.writing=key;P.reach={focus:'f:'+key};draw()})),x[field]?prose(x[field]):small(end?'적지 않았습니다.':'아직 적지 않았습니다.'))
  const d=P.drafts[key],shut=()=>{forget(key);P.writing=null;draw()}
  const save=()=>{
    const p=P,v=written(key,x[field])
    act('edit',{item:x.number,set:{[field]:v},base:{[field]:d?d.base:x[field]}},{id,at:key}).then(r=>{
      if(!r)return
      if(r.status==='conflict')clash(x.number,field,r.conflicts[field],v,p)
      else{forget(key,p);if(p.writing===key)p.writing=null;say('저장했습니다.',{p})}
      draw()
    })
  }
  return h('div.words',{key:'words:'+field},h('h3',{},label),input(key,label,{start:x[field],area:true,rows:6,onenter:save}),
    d&&d.base!==x[field]&&h('p.notewarn',{},icon('alert'),'쓰는 동안 저장된 내용이 바뀌었습니다. 저장할 때 비교해서 고릅니다.'),problem(key),
    h('div.actions',{},small(d?'아직 저장하지 않았습니다. 쓰던 내용은 보관됩니다.':'Ctrl+Enter로 저장'),h('span.push'),d?sure('drop:'+key,'버리기','쓰던 내용을 버릴까요?',shut):button('닫기',shut),button('저장',save,{kind:'primary',busy:busy(id)||!d})))
}

const day0=v=>v?localTime(v):''
const dueField=x=>h('input',{type:'datetime-local','aria-label':'기한',value:day0(x.due_at),onchange:e=>{const v=e.currentTarget.value;change(x,'due_at',v?+new Date(v):null,x.due_at)}})
function basics(x,end){
  const group=x.type==='group',kinds=setting(group?'categories':'kinds')||[]
  return [
    line('우선순위',priorityPick(x)),!group&&!end&&(roles().length>0||x.role||roleMissing(x))&&line('역할',rolePick(x)),
    (kinds.length>0||x.category)&&line(group?'유형':'종류',pick(group?'과제 유형':'작업 종류',[['','정하지 않음'],...kinds.map(k=>[k,k])],x.category,v=>change(x,'category',v||null,x.category))),
    !group&&line('과제',pick('소속 과제',groupChoices(x.group),x.group?.number,v=>change(x,'group',v?+v:null,x.group?.number??null))),
    end?x.due_at&&line('기한',when(x.due_at)):line('기한',dueField(x)),
    line('태그',tagsField(x,end)),
    group&&!end&&line('완료 방식',pick('과제 완료 방식',completionNames,x.completion,v=>change(x,'completion',v,x.completion))),
    line('결과 확인',check('완료 후 확인 표시를 씁니다',x.ack,v=>change(x,'ack',v,x.ack))),
    small('등록 '+when(x.created_at)+', '+who(x.created_by)+(x.source?', 출처 '+x.source:'')),
    ['priority','role','category','group','due_at','completion','ack'].map(f=>clashView(x,f))]
}
function tagsField(x,end){
  const key='tag:'+x.number,save=list=>act('edit',{item:x.number,tags:list},{id:'tags:'+x.number,at:'edit:'+x.number,clear:key})
  const add=()=>{const t=written(key).trim();if(t&&!x.tags.includes(t))save([...x.tags,t]);else{forget(key);draw()}}
  return h('div.tags',{},x.tags.map(t=>h('span.tag',{key:'tag:'+t},h('button.inline',{type:'button',onclick:toList({tag:t})},t),!end&&tool(t+' 태그 빼기','x',()=>save(x.tags.filter(y=>y!==t))))),
    !end&&input(key,'태그 추가',{placeholder:'태그 추가',list:'alltags',maxlength:40,onenter:add,onchange:()=>{}}),!end&&written(key).trim()&&button('추가',add),h('datalist',{id:'alltags'},(P.tags||[]).map(t=>h('option',{value:t.name}))))
}

// Approvals set above the card are shown and cannot be taken away here.
function approvalPicks(own,all,save){
  const has=(list,p,a)=>list.some(v=>v.point===p&&(v.action||'')===(a||'')),upper=all.filter(v=>!has(own,v.point,v.action)),key='point:action'+(P.route.item||'')
  const add=()=>{const a=written(key).trim();if(a&&!has(own,'action',a)){save([...own,{point:'action',action:a}]);forget(key)}}
  return h('div.checks.tall',{},upper.map(v=>h('span.tag',{},pointNames[v.point]+(v.action?': '+v.action:'')+' (위에서 정함)')),
    ['start','complete'].filter(p=>!has(upper,p)).map(p=>check(pointNames[p]+(p==='start'?' 전에 승인':'할 때 승인'),has(own,p),on=>save(on?[...own,{point:p}]:own.filter(v=>v.point!==p)))),
    own.filter(v=>v.point==='action').map(v=>h('span.tag',{},'실행 직전: '+v.action,tool(v.action+' 승인 조건 빼기','x',()=>save(own.filter(y=>y!==v))))),
    h('div.pair',{},input(key,'승인받을 행위',{placeholder:'승인받을 행위. 예: 발송',onenter:add,maxlength:100}),button('추가',add)))
}
function conditions(x,plans){
  const at='plan:'+x.number
  return [
    line('실행 방식',pick('실행 방식',[['','따로 정하지 않음 ('+modeNames[x.mode?setting('mode'):x.mode_now]+')'],...Object.entries(modeNames)],x.mode,v=>change(x,'mode',v||null,x.mode))),
    line('승인',approvalPicks(x.approvals.own,x.approvals.all,v=>change(x,'approvals',v,x.approvals.own))),
    line('화면',check('화면을 써야 하는 작업',x.needs_screen,v=>change(x,'needs_screen',v,x.needs_screen))),
    line('문제를 넘길 곳',pick('해결하지 못한 문제를 받을 곳',[['','프로젝트 설정 ('+(setting('escalate')==='user'?'나':setting('escalate'))+')'],['user','나'],...roles().map(r=>[r,r])],x.escalate,v=>change(x,'escalate',v||null,x.escalate))),
    uses().ai&&line('추론 강도',pick('추론 강도',[['','역할 설정을 따름'],...['low','medium','high','xhigh','max'].map(v=>[v,v])],x.effort,v=>change(x,'effort',v||null,x.effort))),
    uses().automatic&&line('예약 실행',h('div',{},plans.map(s=>h('div.pair',{},small(ruleText(s.rule)+(s.next_at?', 다음 '+when(s.next_at):s.enabled?'':', 꺼짐')),s.enabled&&button('예약 취소',()=>act('schedule.stop',{id:s.id},{id:s.id,done:'예약을 취소했습니다. 작업은 그대로입니다.'})))),
      h('div.pair',{},h('input',{type:'datetime-local','aria-label':'예약할 시각',value:written(at),oninput:e=>{write(at,e.currentTarget.value);draw()}}),button('예약',()=>act('schedule.save',{item:x.number,name:x.title.slice(0,120),rule:{at:written(at)}},{at,clear:at,done:'예약했습니다. 필요한 승인은 그대로 받습니다.'}),{busy:!written(at)||busy(at)})),problem(at))),
    uses().automatic&&button('배정 미리 보기',()=>act('assign.preview',{item:x.number},{id:'preview'}).then(r=>{if(r&&P){P.preview={item:x.number,r};draw()}}),{busy:busy('preview')}),
    P.preview?.item===x.number&&previewView(P.preview.r),
    ['mode','approvals','needs_screen','escalate','effort'].map(f=>clashView(x,f))]
}
function previewView(r){
  return h('div.box',{role:'status'},h('strong',{},r?.starts?'지금 시작할 수 있습니다':'아직 시작하지 않습니다'),
    !r?.starts&&r?.text&&h('p',{},r.text),r?.until&&small(when(r.until)+' 이후'),
    r?.model&&h('p',{},'모델: '+[r.model.split('/').at(-1),r.effort].filter(Boolean).join(' ')),r?.reason&&small(r.reason))
}

const linkWords={'needs/out':'먼저 끝나야 할 작업','needs/in':'이 작업을 기다리는 작업','follows/out':'원본 작업','follows/in':'후속 작업','related/out':'관련 작업','related/in':'관련 작업'}
function linksPart(x,end){
  const key='link:'+x.number,kind=written(key+':kind','needs'),add=()=>act('link',{item:x.number,to:written(key).trim(),kind},{at:key,clear:[key]})
  return [...new Set(Object.values(linkWords))].map(word=>{
    const list=x.links.filter(l=>linkWords[l.kind+'/'+l.way]===word)
    return list.length>0&&h('div.linked',{},h('h4',{},word),list.map(l=>h('div.pair',{key:'link:'+l.kind+l.way+l.number},h('button.row.tight',{type:'button',onclick:()=>go({view:'card',item:l.number})},h('span.glyph.'+l.status,{},icon(l.status,statusNames[l.status])),h('span.title',{},h('span.num',{},'#'+l.number),' '+l.title)),
      tool('#'+l.number+' 연결 끊기','x',()=>act('link',{item:l.way==='out'?x.number:l.number,to:l.way==='out'?l.number:x.number,kind:l.kind,remove:true},{id:key,done:'연결을 끊었습니다.'})))))
  }).concat([!x.links.length&&small('연결한 작업이 없습니다.'),h('div.pair',{},pick('관계',{needs:'먼저 끝나야 할 작업',related:'관련 작업',follows:'원본 작업'},kind,v=>{write(key+':kind',v,'needs');draw()}),input(key,'연결할 작업 번호',{placeholder:'#번호',onenter:add,size:7}),button('연결',add,{busy:!written(key).trim()||busy(key)})),problem(key)])
}

function timesPart(x){
  const t=x.times,held=Object.entries(t.held)
  return h('dl.plain',{},[['등록',when(t.created)],['처음 시작',t.started?when(t.started):'아직'],t.finished&&['완료',when(t.finished)],
    t.elapsed!==null&&['시작 후 경과',span(t.elapsed)],t.beforeRun!==null&&['첫 배정까지',span(t.beforeRun)],
    ...held.map(([why,ms])=>['보류: '+why,span(ms)]),...t.runs.map(r=>['실행: '+who(r.by.split('/').at(-1)),span(r.ms)])].filter(Boolean).map(([k,v])=>[h('dt',{},k),h('dd',{},v)]))
}

// History
const eventText=e=>{
  const d=e.data||{}
  switch(e.kind){
    case 'created':return '등록'
    case 'edited':return Object.keys(d.after||{}).map(k=>fieldNames[k]||k).join(', ')+' 수정'
    case 'status':return (statusNames[d.from]||'')+' → '+statusNames[d.to]+(e.text?': '+e.text:'')
    case 'linked':return ({needs:'선행',related:'관련',follows:'원본'}[d.kind]||'')+' 연결 '+e.text
    case 'unlinked':return '연결 해제 '+e.text
    case 'tagged':return '태그 '+(e.text||'없음')
    case 'attached':return '자료 연결 '+e.text
    case 'detached':return '자료 연결 해제 '+e.text
    case 'relinked':return '자료 위치 변경 '+e.text
    case 'record':return recordNames[d.type]||'기록'
    case 'question.asked':case 'problem':return '질문 '+e.text
    case 'question.answered':return '답변 '+e.text
    case 'question.withdrawn':return '질문을 거둠'
    case 'approval.requested':return '승인 요청 '+e.text
    case 'approval.decided':return ({approved:'승인',rejected:'반려',held:'승인 보류'}[d.decision]||'승인 결정')+(e.text?': '+e.text:'')
    case 'approval.replaced':return '내용이 바뀌어 승인 요청을 새로 함'
    case 'approval.used':return '승인받은 행위 실행 '+e.text
    case 'approval.result':return '실행 결과 '+e.text
    case 'run.started':return '담당 배정 '+[d.model?.split('/').at(-1)||who(d.executor),d.effort].filter(Boolean).join(' ')+(e.text?': '+e.text:'')
    case 'run.ended':return '담당 실행 끝'+(e.text?': '+e.text:'')
    case 'run.waiting':return '실행 자리 반납'+(e.text?': '+e.text:'')
    case 'run.resumed':return '담당이 이어서 함'
    case 'run.asked':return '지금 실행 요청'
    case 'run.unasked':return '실행 요청 취소'
    case 'late':return '이전 담당의 뒤늦은 결과'
    case 'acked':return '결과 확인함'
    case 'schedule.added':case 'schedule.changed':return '예약 저장'
    case 'schedule.stopped':return '예약 취소'
    case 'schedule.ran':return '예약 실행'
    case 'schedule.missed':return '놓친 예약 '+(d.count||'')+'회'
    default:return e.text||{'run.attached':'담당 세션 연결','run.nudged':'담당에게 이어서 하도록 알림','resume.asked':'재개 요청','question.arranged':'질문 정리'}[e.kind]||e.kind
  }
}
const who=a=>a==='user'?'나':a==='automation'?'작업판':a==='script'?'스크립트':String(a).replace(/^ai:.{9,}$/,'AI 세션').replace(/^external:/,'외부 ')
const short=v=>v===null||v===''||v===undefined?'없음':typeof v==='object'?JSON.stringify(v):String(v)
function eventRow(given){
  // Long words come shortened. The whole of one entry is read when it is asked for.
  const e=P.whole?.[given.id]||given,key='event:'+e.id,whole=()=>act('history',{item:P.route.item,after:e.id-1,limit:1,full:true},{id:key}).then(r=>{if(r?.[0]&&P){(P.whole??={})[e.id]=r[0];draw()}})
  const edited=e.kind==='edited'&&Object.keys(e.data.after||{})
  return h('li.event',{key},h('div.eventline',{},h('span',{},eventText(e)),time(e.at)),small(who(e.actor)),e.body&&prose(e.body),e.cut&&button('전체 내용 보기',whole,{busy:busy(key)}),
    edited?.length>0&&h('button.inline',{type:'button','aria-expanded':String(!!P.ui.folds[key]),onclick:()=>{P.ui.folds[key]=!P.ui.folds[key];draw()}},'바뀐 내용'),
    edited&&P.ui.folds[key]&&edited.map(k=>h('div.sides',{},h('div',{},h('b',{},'전 '+(fieldNames[k]||k)),h('div.sideText',{},short(e.data.before?.[k]))),h('div',{},h('b',{},'후'),h('div.sideText',{},short(e.data.after[k]))))))
}
function historyPart(x){
  // Older pages are kept beside the newest one, which is read again whenever the card is.
  const last=x.history.at(-1)?.id,past=P.older?.item===x.number?P.older:{list:[]},older=past.list.filter(e=>e.id<last),list=[...x.history,...older],key='memo:'+x.number,type=written(key+':type','memo')
  const more=()=>act('history',{item:x.number,before:list.at(-1).id,limit:50},{id:'older'}).then(r=>{if(r&&P){P.older={item:x.number,list:[...older,...r],end:r.length<50};draw()}})
  const save=()=>act('record',once(key,{type,item:x.number,body:written(key)}),{at:key,clear:[key,key+':key',key+':type'],done:'기록했습니다.'})
  return [h('div.memo',{},input(key,'기록할 내용',{area:true,rows:2,placeholder:'결정이나 알아낸 것을 기록',onenter:save}),written(key)&&h('div.pair',{},pick('기록 유형',recordNames,type,v=>{write(key+':type',v,'memo');draw()}),button('기록',save,{kind:'primary',busy:busy(key)})),problem(key)),
    h('ol.events',{},list.map(eventRow)),!past.end&&x.history.length>=20&&button('이전 이력 더 보기',more,{busy:busy('older')})]
}

function templateForm(x){
  const key='template:'+x.number,save=()=>act('template.save',{name:written(key,x.title.slice(0,60)),data:Object.fromEntries(Object.entries({title:x.title,body:x.body,criteria:x.criteria,category:x.category,role:x.role,mode:x.mode,effort:x.effort,priority:x.priority,approvals:x.approvals.own.length?x.approvals.own:null,tags:x.tags.length?x.tags:null}).filter(([,v])=>v!==null&&v!==''))},{at:key,clear:key,done:'템플릿으로 저장했습니다. 자세히 등록에서 고릅니다.'}).then(r=>{if(r&&P){P.form=null;draw()}})
  return h('form.box',{onsubmit:e=>{e.preventDefault();save()}},input(key,'템플릿 이름',{start:x.title.slice(0,60),maxlength:60}),small('설명, 완료 기준, 역할, 승인 조건과 태그를 함께 저장합니다.'),problem(key),h('div.actions',{},button('닫기',()=>{P.form=null;draw()}),h('button.btn.primary',{type:'submit'},'저장')))
}

// Files. Pictures are read when opened, never before.
const fileIcons={image:'image',document:'file',file:'file',link:'link',commit:'commit',log:'file'}
const sizeText=n=>n>=1048576?(n/1048576).toFixed(1)+'MB':n>=1024?Math.round(n/1024)+'KB':n+'B'
function fileRow(f,{item}={}){
  const key='file:'+f.id,shown=P.images?.[f.id]
  const run=()=>f.missing?0:f.kind==='image'?(shown?(delete P.images[f.id],draw()):loadImage(f)):f.kind==='link'?openUrl(f.location):f.kind==='commit'?(/^https?:/.test(f.repo||'')?openUrl(f.repo.replace(/\.git$/,'')+'/commit/'+f.location):copy(f.location)):
    act('open',{},{id:key,run:async p=>{const r=await ask('open',{scope:p.scope,attachment:f.id});if(r?.ok===false)throw new Refused(r.error)}})
  return h('div.file',{key},h('div.pair',{},h('button.row.tight',{type:'button',onclick:run,disabled:!!f.missing||busy(key),'aria-expanded':f.kind==='image'?String(!!shown):undefined,title:f.location},h('span.glyph',{},icon(fileIcons[f.kind])),h('span.title',{},f.title),small([f.kept?'사본 보관':'',f.size?sizeText(f.size):''].filter(Boolean).join(', '))),
      tool(f.title+' 위치 복사','link',()=>copy(f.location)),item&&sure('detach:'+f.id,'해제','원본은 지우지 않습니다.',()=>act('detach',{attachment:f.id},{id:key,done:'연결을 풀었습니다. 원본은 그대로입니다.'}))),
    f.missing&&h('div.missing',{},h('span.late',{},'원본을 찾을 수 없습니다: '+f.location),h('div.pair',{},input('relink:'+f.id,'새 위치',{placeholder:'새 경로나 주소'}),button('다시 연결',()=>act('relink',{attachment:f.id,location:written('relink:'+f.id)},{at:'relink:'+f.id,clear:'relink:'+f.id})),problem('relink:'+f.id))),
    shown&&h('button.picture',{type:'button','aria-label':f.title+' 크게 보기',onclick:()=>{P.zoom=f.id;P.reach={focus:'zoom'};draw()}},h('img',{src:shown,alt:f.title})),problem(key))
}
const imageTypes={jpg:'jpeg',svg:'svg+xml'}
// Whole groups of three bytes, so that the pieces of base64 can be joined as they are.
const READ=600000
const loadImage=f=>act('file',{},{id:'file:'+f.id,at:'file:'+f.id,run:async p=>{
  let data='',ext='png'
  for(let offset=0,more=true;more;offset+=READ){
    const part=await call('file',{attachment:f.id,offset,length:READ},p)
    data+=part.data;ext=part.ext;more=part.more
  }
  (p.images??={})[f.id]='data:image/'+(imageTypes[ext]||ext)+';base64,'+data
}})
const zoomView=()=>P?.zoom&&P.images?.[P.zoom]?h('div.zoom',{role:'dialog','aria-modal':'true','aria-label':'이미지 크게 보기'},button('닫기',()=>{P.zoom=null;draw()},{key:'zoom',ico:'x'}),h('div',{},h('img',{src:P.images[P.zoom],alt:''}))):null
const PIECE=500000,MOST=64*1024*1024
const base64=file=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).replace(/^[^,]*,/,''));r.onerror=()=>no(new Refused({message:'파일을 읽지 못했습니다.'}));r.readAsDataURL(file)})
function upload(item,files){
  const purpose=written('attach:'+item+':purpose','reference')
  return act('attach',{},{id:'attach:'+item,at:'attach:'+item,done:files.length+'개를 보관하고 연결했습니다.',run:async p=>{
    for(const file of files){
      if(file.size>MOST)throw new Refused({message:'64MB보다 큰 파일은 경로로 연결하세요: '+file.name})
      const data=await base64(file),id=crypto.randomUUID(),total=Math.max(1,Math.ceil(data.length/PIECE))
      let r
      for(let index=0;index<total;index++){
        r=await ask('upload',{scope:p.scope,id,index,total,data:data.slice(index*PIECE,(index+1)*PIECE),input:{item,title:file.name||'붙여넣은 이미지.png',purpose}})
        if(r?.ok===false)throw new Refused(r.error)
      }
    }
  }})
}
function filesPart(x){
  const key='attach:'+x.number,purpose=written(key+':purpose','reference'),keepCopy=written(key+':keep',false)
  const add=()=>act('attach',{item:x.number,location:written(key).trim(),purpose,...(keepCopy?{keep:true}:{})},{at:key,clear:[key,key+':keep'],done:'연결했습니다.'})
  const list=p=>x.files.filter(f=>f.purpose===p)
  return h('section.part.files',{key:'files','aria-label':'자료',ondragover:e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault()},ondrop:e=>{if(!e.dataTransfer.files.length)return;e.preventDefault();upload(x.number,[...e.dataTransfer.files])},
      onpaste:e=>{const files=[...e.clipboardData.files];if(files.length){e.preventDefault();upload(x.number,files)}}},
    [['result','결과 자료'],['reference','참고 자료']].map(([p,t])=>list(p).length>0&&h('div.linked',{},h('h3',{},t),list(p).map(f=>fileRow(f,{item:x.number})))),
    fold('attach','자료 연결',()=>[h('div.pair',{},input(key,'경로, 주소나 커밋',{placeholder:'경로, 주소, 커밋. 이미지는 붙여넣기',onenter:add}),button('연결',add,{busy:!written(key).trim()||busy(key)})),
      h('div.pair',{},pick('구분',{reference:'참고 자료',result:'결과 자료'},purpose,v=>{write(key+':purpose',v,'reference');draw()}),check('지금 내용을 사본으로 보관',keepCopy,v=>{write(key+':keep',v,false);draw()})),
      h('label.btn.outline',{},'파일 골라 보관',h('input.hide',{type:'file',multiple:true,onchange:e=>{const files=[...e.currentTarget.files];e.currentTarget.value='';if(files.length)upload(x.number,files)}})),
      busy(key)&&small('저장하는 중입니다.')]),problem(key))
}
