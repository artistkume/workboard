'use strict'
// The board, the list and the pieces both show a task with.
const pages={}
const uses=()=>P.over?.uses||{automatic:false,paused:false,roles:[],ai:false}
const roles=()=>(setting('roles')||[]).map(r=>r.key)
const groupChoices=now=>[['','없음'],...(P.groups||[]).map(g=>[g.number,'#'+g.number+' '+g.title]),...(now&&!(P.groups||[]).some(g=>g.number===now.number)?[[now.number,'#'+now.number+' '+now.title]]:[])]
async function loadGroups(p){p.groups=(await call('list',{type:'group',open:true,limit:200,count:false,waits:false},p)).items}

// What a card is doing in one word and, when it stands still, why. need marks what only the
// person can move on. An ordinary wait is never marked.
const byPerson=(w,x)=>['question','approval','role'].includes(w.kind)||w.kind==='needs'&&/취소/.test(w.text)||w.kind==='held'&&x.resume_on==='manual'
// Who holds a card, told from the run that is open for it. A chat the person opened is an AI too.
const worker=x=>!x.executor?'':x.origin==='external'?'외부':x.executor==='script'?'스크립트':x.session||x.model||x.executor==='orca'||x.executor.startsWith('ai:')?'AI':x.executor==='user'?'내가':x.executor
function standing(x){
  const waits=[...x.waits||[],x.unassigned].filter(Boolean),need=!closed(x)&&waits.some(w=>byPerson(w,x))
  if(x.status==='done')return {ico:'done',word:'완료',need:false,why:x.ack&&!x.acked_at?'결과 확인 전':''}
  if(x.status==='canceled')return {ico:'canceled',word:'취소',need:false,why:''}
  if(x.status==='active')return {ico:'active',word:[worker(x),x.run_status==='starting'?'시작하는 중':'진행'].filter(Boolean).join(' '),need:false,why:''}
  const reasons=[...new Set([x.status==='held'?x.hold_reason:'',...waits.filter(w=>!(w.kind==='held'&&w.text===x.hold_reason)).map(waitText)].filter(Boolean))]
  return {ico:need?'alert':x.status,word:statusNames[x.status],need,why:[x.request?'실행 요청됨':'',...reasons].filter(Boolean).join(' / ')}
}
const waitText=w=>w.kind==='question'?'답변을 기다림':w.kind==='approval'?(/반려/.test(w.text)?w.text:w.text+'을 기다림'):w.at?when(w.at)+'에 재개':w.text+(w.kind==='needs'&&!/취소/.test(w.text)?' 완료를 기다림':'')
// The same reasons as links to what would settle them.
const waitLink=w=>{
  const to=w.kind==='question'?{view:'asks',question:w.question}:w.kind==='approval'?{view:'asks',approval:w.approval}:w.item?{view:'card',item:w.item}:null
  return to?h('button.inline',{type:'button',onclick:()=>go(to)},waitText(w)):h('span',{},waitText(w))
}
const clockOf=x=>x.status==='active'?time(x.run_at||x.started_at||x.updated_at,'span'):closed(x)?time(x.finished_at||x.updated_at):time(x.updated_at)
// An AI that could not tell its session is written down as unnamed. There is no chat to open.
const hasChat=x=>!!x.session&&x.session!=='unnamed'
// What opens the chat that holds a card, and whether it is being opened.
const openSession=x=>{const id='session:'+x.number;return [()=>act('session.open',{item:x.number},{id,done:'담당 세션을 열었습니다.'}),busy(id)]}
const progress=(n,label='완료한 작업')=>h('span.progress',{},
  h('span.bar',{role:'progressbar','aria-label':label,'aria-valuemin':0,'aria-valuemax':n.total,'aria-valuenow':n.done},(()=>{const i=h('i');i.style.width=(n.total?100*n.done/n.total:0)+'%';return i})()),
  small(n.done+' / '+n.total+' 완료'+(n.active?', 진행 '+n.active:'')+(n.held?', 보류 '+n.held:'')+(n.canceled?', 취소 '+n.canceled:'')))

function row(x,{chosen,inGroup}={}){
  const s=standing(x),[show,showing]=openSession(x),opened=P.ui.strip===x.number,title='edit:'+x.number+':title',editing=opened&&!closed(x)&&(!!P.drafts[title]||P.writing===title)
  return h('div.line'+(s.need?'.need':'')+(closed(x)?'.closed':''),{key:'row:'+x.number,role:'listitem'},
    h('div.rowbar',{},
      chosen&&h('input.choose',{type:'checkbox','aria-label':'#'+x.number+' 선택',checked:chosen.has(x.number),onchange:()=>{chosen.has(x.number)?chosen.delete(x.number):chosen.add(x.number);draw()}}),
      // A field cannot stand inside a button, so the row is no button while its title is written.
      h(editing?'div.row.writing':'button.row',editing?{}:{type:'button',key:'open:'+x.number,'data-nav':true,onclick:()=>go({view:'card',item:x.number})},
        h('span.glyph.'+x.status,{},icon(x.type==='group'&&!closed(x)&&!s.need?'group':s.ico)),
        h('span.main',{},
          editing?titleField(x,true):h('span.title',{},h('span.num',{},'#'+x.number),' '+x.title),
          h('span.meta',{},h('span.word',{},s.word),
            x.priority?h('span',{},priorityNames[x.priority]):null,
            s.why&&h('span.why',{},s.why),
            x.role&&role(x.role),
            x.due_at&&!closed(x)&&h('span'+(x.due_at<Date.now()?'.late':''),{},(x.due_at<Date.now()?'기한 지남 ':'기한 ')+day(x.due_at)),
            x.group_number&&!inGroup&&h('span.of',{},x.group_title),
            x.status==='active'&&x.model&&h('span.model',{},x.model.split('/').at(-1)),
            x.mode==='board'&&x.source&&h('span',{},x.source)),
          x.progress&&progress(x.progress)),
        !editing&&clockOf(x)),
      opened&&!closed(x)&&!editing&&tool('#'+x.number+' 제목 수정','edit',()=>{P.writing=title;P.reach={focus:'f:'+title,near:part()};draw()},{key:'retitle:'+x.number}),
      hasChat(x)&&tool('#'+x.number+' 담당 세션 열기','open',show,{title:'담당 세션 열기',key:'session:'+x.number,'aria-disabled':showing?'true':undefined}),
      tool('#'+x.number+' 빠른 수정','down',()=>{P.ui.strip=opened?undefined:x.number;if(P.writing?.endsWith(':title'))P.writing=null;draw()},{title:opened?'접기':'펼치기','aria-expanded':String(opened),key:'more:'+x.number})),
    opened&&h('div.strip',{},
      h('div.pair',{},priorityPick(x),!closed(x)&&x.type==='task'&&rolePick(x)),
      actions(x)))
}
const rows=(list,opt)=>h('div.rows',{role:'list'},list.map(x=>row(x,opt)))

// Simple fields are saved as soon as they are chosen, each with the value it was changed from.
const change=(x,field,v,base,extra={},p=P)=>act('edit',{item:x.number,set:{[field]:v},base:{[field]:base}},{id:'edit:'+x.number+':'+field,at:'edit:'+x.number,...extra}).then(r=>{
  if(r?.status==='conflict'){clash(x.number,field,r.conflicts[field],v,p);draw()}
  return r
})
// Saves words that can be written on meanwhile. What then differs from what was sent is the next
// change, begun from what is saved now. Tells whether it was saved.
function saveWords(x,field,v,base,at='edit:'+x.number+':'+field){
  const p=P,key='edit:'+x.number+':'+field
  return change(x,field,v,base,{at}).then(r=>{
    const saved=!!r&&r.status!=='conflict',now=p.drafts[key]
    if(saved){
      forget(clashOf(key),p)
      if(now?.v===v)forget(key,p)
      if(now){
        // The page still shows the words from before until it is read again.
        const kept=now.base=field==='title'?v.replace(/\s+/g,' ').trim():v.trim()
        for(const shown of [x,p.data?.x])if(shown?.number===x.number)shown[field]=kept
      }
    }
    // Words that were put back while they were being saved may be no change any more.
    if(p.drafts[key])write(key,now.v,now.base,p)
    if(saved&&!p.drafts[key]&&p.writing===key)p.writing=null
    return saved
  })
}
const priorityPick=x=>pick('우선순위',[[2,priorityNames[2]],[1,priorityNames[1]],[0,priorityNames[0]],[-1,priorityNames[-1]],[-2,priorityNames[-2]]],x.priority,v=>change(x,'priority',+v,x.priority))
// A request to run that was refused for want of a role is told here, where the role is chosen.
const roleMissing=x=>!x.role&&P.form?.item===x.number&&P.form.kind==='run'&&P.err['role:'+x.number]
function rolePick(x){
  const key='role:'+x.number,missing=roleMissing(x),id='role-problem-'+x.number
  return [roles().length||x.role?pick('맡을 역할',[['',missing?'역할 선택':'역할 없음'],...roles().map(r=>[r,r])],x.role,v=>{delete P.err[key];change(x,'role',v||null,x.role)},{key,...(missing?{'aria-invalid':'true','aria-describedby':id}:{})}):
      missing&&button('역할 설정 열기',()=>go({view:'settings',key:'roles'}),{key,'aria-describedby':id}),
    missing&&h('p.problem',{role:'alert',id},icon('alert'),missing)]
}
// inPlace is for a row, where the title is a field only while it is written.
function titleField(x,inPlace){
  const key='edit:'+x.number+':title',shut=p=>{p.reach={focus:'retitle:'+x.number,near:part()}}
  const leave=inPlace&&(()=>{forget([key,clashOf(key)]);if(P.writing===key)P.writing=null;shut(P);draw()})
  const save=()=>{
    const d=P.drafts[key],p=P
    if(busy(key))return
    if(!d)return leave&&leave()
    // While a clash is shown, its box is where the choice is made.
    if(unsettled(key))return
    saveWords(x,'title',d.v,d.base).then(saved=>{
      if(saved&&!p.drafts[key]&&inPlace&&p===P&&document.activeElement?.dataset.k==='f:'+key)shut(p)
      draw()
    })
  }
  return h('div.titlefield',{},input(key,'제목',{start:x.title,maxlength:200,onenter:save,onescape:leave,...(inPlace?{onfocus:()=>{P.writing=key}}:{})}),P.drafts[key]&&button('저장',save,{kind:'primary',busy:unsettled(key)}),leave&&tool('제목 수정 취소','x',leave),problem(key))
}

// A saved value in the words of the screen.
function fieldText(field,v){
  if(['needs_screen','ack'].includes(field))return v?'예':'아니요'
  if(field==='approvals')return (v||[]).map(a=>pointNames[a.point]+(a.action?': '+a.action:'')).join(', ')||'없음'
  if(v===''||v===null||v===undefined)return field==='mode'?'따로 정하지 않음':'없음'
  return field==='priority'?priorityNames[v]:field==='due_at'?when(v):field==='mode'?modeNames[v]||String(v):field==='status'?statusNames[v]:field==='group'?'#'+v:field==='completion'?completionNames[v]:typeof v==='object'?JSON.stringify(v):String(v)
}
// Two people changed the same words. Both stay readable until one is chosen. What is still being
// written is the draft itself. mine is for the fields that have none.
function clash(item,field,c,mine,p){write('clash:'+item+':'+field,{current:c.current??'',mine},null,p)}
function clashView(x,field){
  const key='clash:'+x.number+':'+field,c=P.drafts[key]?.v,own='edit:'+x.number+':'+field,p=P
  if(!c)return null
  const mine=P.drafts[own]?P.drafts[own].v:c.mine
  const word=v=>fieldText(field,v)
  const compare=(a,b)=>{const other=new Set(word(b).split('\n'));return h('div.sideText',{},word(a).split('\n').map(t=>h(other.has(t)?'div':'div.differs',{},t||' ')))}
  const settle=()=>saveWords(x,field,mine,c.current===''&&!['title','body','criteria'].includes(field)?null:c.current,null).then(saved=>{if(saved)say('저장했습니다.',{p});draw()})
  return h('div.clash',{key,role:'alert'},h('strong',{},josa(fieldNames[field],'이','가')+' 그사이 바뀌었습니다'),small('아직 덮어쓰지 않았습니다. 남길 내용을 고르세요.'),
    h('div.sides',{},h('div',{},h('b',{},'지금 저장된 내용'),compare(c.current,mine)),h('div',{},h('b',{},'내가 쓴 내용'),compare(mine,c.current))),
    h('div.actions',{},button('저장된 내용 사용',()=>{forget([key,own]);if(p.writing===own)p.writing=null;draw()}),
      ['body','criteria','title'].includes(field)&&button('직접 합치기',()=>{forget(key);P.drafts[own]={v:mine,base:c.current,at:Date.now()};P.touched.add(own);keep();draw()}),
      button('내 내용으로 저장',settle,{kind:'primary',busy:busy(own)})))
}

// Whether this PC may start the card for the person.
const startable=x=>uses().automatic&&x.type==='task'&&!['board','external'].includes(x.mode_now||x.mode)
// What may be done with a card now. Starting and stopping work are always their own buttons.
function actions(x){
  const n=x.number,open=(kind)=>()=>{P.form=P.form?.item===n&&P.form.kind===kind?null:{item:n,kind};P.reach={focus:'form:'+n};draw()}
  const auto=startable(x),id='do:'+n,b={busy:busy(id)}
  const plain=(name,done,extra)=>()=>act(name,{item:n,...extra},{id,done})
  return h('div.does',{},h('div.actions',{},
    x.status==='waiting'&&x.type==='task'&&button('내가 시작',()=>act('start',{item:n},{id}).then(r=>r?.status==='blocked'?say('아직 시작할 수 없습니다: '+r.blockers.map(waitText).join(', '),{kind:'warn',link:r.blockers[0].approval||r.blockers[0].question?{view:'asks',approval:r.blockers[0].approval,question:r.blockers[0].question}:r.blockers[0].item?{view:'card',item:r.blockers[0].item}:undefined}):r?.status==='taken'?say('이미 다른 담당이 맡고 있습니다.',{kind:'warn'}):0),{ico:'play',...b}),
    auto&&['waiting','held'].includes(x.status)&&(x.request?button('실행 요청 취소',plain('run','실행 요청을 거뒀습니다.',{cancel:true}),b):button('지금 실행',open('run'),{ico:'play',...b})),
    x.status==='held'&&button('재개',()=>act('resume',{item:n},{id,done:r=>r.message||(r.status==='waiting'&&r.blockers?.length?'아직 기다리는 것이 있습니다: '+r.blockers.map(waitText).join(', '):'재개했습니다.')}),{ico:'play',...b}),
    x.status==='done'&&!!x.ack&&!x.acked_at&&button('결과 확인함',plain('acknowledge','확인했다고 표시했습니다.'),{ico:'check',...b}),
    !closed(x)&&button('완료',open('complete'),{ico:'check',...b}),
    ['waiting','active'].includes(x.status)&&button('보류',open('hold'),{ico:'pause',...b}),
    !closed(x)&&button('취소',open('cancel'),b),
    closed(x)&&x.type==='task'&&button('다시 열기',open('reopen'),b)),
    auto&&x.status==='waiting'&&!x.request&&h('div',{},h('div',{},small('내가 시작: AI를 열지 않고 내가 맡습니다.')),h('div',{},small('지금 실행: 역할에 정한 AI나 스크립트에 맡깁니다.'))),
    P.form?.item===n&&doForm(x,P.form.kind),problem('edit:'+n),
    ['priority','role','title'].map(f=>P.route.view!=='card'&&clashView(x,f)))
}
const formWords={hold:['보류 사유','보류'],complete:['결과 요약','완료'],cancel:['취소 사유','작업 취소'],reopen:['다시 여는 이유','다시 열기'],run:['','실행 요청']}
function doForm(x,kind){
  const n=x.number,key='form:'+n+':'+kind,[label,verb]=formWords[kind],id='do:'+n,shut=()=>{P.form=null;draw()}
  const until=written(key+':until','manual'),full=written(key+':full',setting('whenFull')||'next')
  const needRole=near=>(err,text,p)=>{
    if(err.code!=='no_role')return false
    p.err['role:'+n]=text
    if(p.route.view==='card')p.ui.folds.basic=true
    if(p===P)p.reach={focus:'role:'+n,near}
    return true
  }
  const submit=()=>{
    const text=written(key),given={hold:{reason:text,until,...(until==='time'?{resume_at:written(key+':at')}:{})},complete:{summary:text},cancel:{reason:text},reopen:{reason:text},run:{full}}[kind]
    act(kind,{item:n,...given},{id,at:key,clear:[key,key+':until',key+':at',key+':full'],done:r=>r.status==='blocked'?'':r.message||{hold:'보류했습니다.',complete:'완료했습니다.',cancel:'취소했습니다.',reopen:'다시 열었습니다.',run:'실행을 요청했습니다.'}[kind],refused:kind==='run'&&needRole(part())}).then(r=>{
      if(!r)return
      if(r.status==='blocked')say('아직 실행할 수 없습니다: '+r.blockers.map(waitText).join(', '),{kind:'warn'})
      if(P?.form?.item===n)P.form=null
      draw()
    })
  }
  return h('form.box',{key,onsubmit:e=>{e.preventDefault();submit()}},
    label&&input(key,label,{area:true,rows:2,placeholder:label+(kind==='hold'?'':' (선택)'),onenter:submit}),
    kind==='hold'&&h('div.pair',{},pick('다시 시작할 때',[['manual','내가 재개할 때'],['ready','선행, 답변, 승인이 갖춰지면'],['time','정한 시각'],['event','외부 조건이 풀리면']],until,v=>{write(key+':until',v,'manual');draw()}),
      until==='time'&&h('input',{type:'datetime-local','aria-label':'재개 시각',value:written(key+':at'),oninput:e=>write(key+':at',e.currentTarget.value)})),
    kind==='run'&&h('fieldset',{},h('legend',{},'빈자리가 없으면'),['next','extra'].map(v=>h('label.check',{},h('input',{type:'radio',name:key,checked:full===v,onchange:()=>{write(key+':full',v,setting('whenFull')||'next');draw()}}),{next:'다음 빈자리에서 실행',extra:'전체 한도 안에서 바로 추가 실행'}[v]))),
    kind==='run'&&small('승인과 선행 조건은 그대로 지킵니다. 다른 작업의 순서는 바뀌지 않습니다.'),
    problem(key),h('div.actions',{},button('닫기',shut),h('button.btn.primary',{type:'submit',key:label?undefined:'form:'+n,disabled:busy(id)},verb)))
}

// The same request sent again after an answer was lost makes no second card. Other words are
// another request.
function once(key,given){
  const of=JSON.stringify(given)
  if(P.drafts[key+':key']?.v.of!==of){write(key+':key',{of,id:crypto.randomUUID()},null)}
  return {...given,key:P.drafts[key+':key'].v.id}
}
// One line and Enter.
function quickAdd(group,placeholder='할 일을 적고 Enter'){
  const key='add'+(group?':'+group:'')
  const save=()=>{
    const title=written(key).trim()
    if(!title)return
    act('add',once(key,{title,...(group?{group}:{})}),{at:key,clear:[key,key+':key'],done:r=>'#'+r.number+' 등록했습니다.'})
  }
  return h('div.quick',{},h('div.quickline',{},icon('plus'),input(key,'새 작업 제목',{placeholder,maxlength:200,onenter:save,class:'quickinput',enterkeyhint:'done'}),
    written(key).trim()?button('등록',save,{kind:'primary',busy:busy(key)}):tool('자세히 등록','edit',()=>go({view:'new',group}))),problem(key))
}

const section=(key,title,count,body,{more,extra,kind=''}={})=>h('section.part'+(kind?'.'+kind:''),{key:'part:'+key,'aria-labelledby':'part-'+key},
  h('div.parthead',{},h('h2',{id:'part-'+key},title),count!==undefined&&count!==null&&h('span.count',{},count),h('span.push'),extra,more&&button('모두 보기',more,{kind:'quiet','aria-label':title+' 모두 보기'})),body)
const toList=filter=>()=>{P.ui.list={filter,at:0};keep();go({view:'list'})}

const askRow=(ico,word,x,to,title)=>h('div.line.need',{key:'ask:'+ico+(x.number??x.id),role:'listitem'},h('div.rowbar',{},h('button.row',{type:'button','data-nav':true,onclick:()=>go(to)},
  h('span.glyph.need',{},icon(ico)),h('span.main',{},h('span.title',{},title),h('span.meta',{},h('span.word',{},word),x.item&&!title.startsWith('#'+x.item+' ')&&h('span.of',{},'#'+x.item+' '+(x.item_title||'')))),time(x.asked_at||x.requested_at))))
const approvalTitle=a=>a.point==='action'?a.action+(a.target?' → '+a.target:''):(a.item_title||'작업')+' '+pointNames[a.point]
// Why a role runs fewer at once than its settings name. The board tells what limits it, the words are here.
const limitWhy=s=>s.why.map(w=>w.key==='executors'?'지정 폴더가 '+w.folders+'개':'작업 속도 ‘'+speedNames[w.speed]+'’의 수가 '+w.count+'개').join('이고 ')+'여서 '+s.auto+'개까지 자동 배정합니다.'
// All that decides the number, also what the role shares with others.
const limitText=(st,s)=>{
  const all=Math.min(st.limitHere??Infinity,st.limit)
  return [s.why.length?limitWhy(s):s.auto+'개까지 자동 배정합니다.',Math.min(s.hurried,all)>s.auto&&'초기화 직전 자동 가속 때는 '+Math.min(s.hurried,all)+'개까지 늘어납니다.',
    all<s.auto?(st.limitHere===all?'프로젝트의 모든 역할을':'이 PC의 모든 프로젝트를')+' 합해 '+all+'개까지만 실행합니다.':Math.min(s.total,all)>s.auto&&'지금 실행에서 추가하면 '+Math.min(s.total,all)+'개까지 실행합니다.'].filter(Boolean).join(' ')
}
const speedPick=()=>pick('작업 속도',speedNames,uses().speed,v=>act('settings.set',{key:'speed',value:v,here:P.settings.speed?.from!=='pc'},{id:'speed',done:'새 배정부터 적용합니다.'}))
const pauseButton=()=>uses().paused?button('자동 배정 재개',()=>act('settings.set',{key:'paused',value:false,here:true},{id:'paused',done:'자동 배정을 다시 시작합니다.'}),{ico:'play',busy:busy('paused')}):
  button('일시 중지',()=>act('settings.set',{key:'paused',value:true,here:true},{id:'paused',done:'새 자동 배정만 멈췄습니다. 진행 중인 작업은 계속됩니다.'}),{ico:'pause',busy:busy('paused')})

const parts={
  attention(o){
    const a=o.attention,asks=o.schedules.filter(s=>s.asks),told=new Set(a.questions.filter(q=>q.kind==='problem').map(q=>q.item)),held=a.held.filter(x=>!told.has(x.number)).filter(x=>!a.overdue.some(y=>y.number===x.number))
    const list=[...a.questions.map(q=>askRow(q.kind==='problem'?'alert':'question',q.kind==='problem'?'문제 해결 필요':q.required?'답변 필요':'질문',q,{view:'asks',question:q.number},q.title)),
      ...a.approvals.map(p=>askRow('approval',p.status==='held'?'승인 보류 중':'승인 필요',p,{view:'asks',approval:p.number},approvalTitle(p))),
      ...asks.map(s=>askRow('calendar','놓친 예약 '+s.asks+'회 확인',{id:s.id},{view:'schedules',id:s.id},s.name)),
      ...a.overdue.filter(x=>!told.has(x.number)).map(x=>row(x)),...held.map(x=>row(x))]
    return section('attention','확인할 일',list.length||null,[list.length?h('div.rows',{role:'list'},list):h('p.empty',{},'지금 처리할 일이 없습니다.'),
      a.unseen.length>0&&h('div.optional',{},h('h3',{},'결과 확인 (선택)'),rows(a.unseen))],{kind:list.length?'attention':''})
  },
  active(o){
    const auto=uses().automatic
    return section('active','진행 중',o.counts.active||0,[auto&&uses().paused&&h('p.notewarn',{},icon('pause'),'자동 배정이 멈춰 있습니다. 지금 실행은 쓸 수 있습니다.'),
      o.active.length?rows(o.active):h('p.empty',{},'진행 중인 작업이 없습니다.')],{extra:auto&&pauseButton(),more:o.counts.active>o.active.length&&toList({status:['active']})})
  },
  next(o){
    const auto=uses().automatic,count=(o.counts.waiting||0)-(o.shown?.total||0)
    return section('next','다음 작업',count,[auto&&o.next.length>0&&h('p.note',{},'시작 전 '+count+'건, 자동 배정 대상 '+o.assignable+'건'),o.next.length?rows(o.next):h('p.empty',{},'시작 전인 작업이 없습니다.')],{more:o.next.length>0&&(auto?()=>go({view:'queue'}):toList({status:['waiting'],type:'task',...(o.shown?{mode:Object.keys(modeNames).filter(m=>m!=='board')}:{})}))})
  },
  shown(o){return o.shown?.items.length?section('shown','표시 전용',o.shown.total,rows(o.shown.items),{more:toList({status:['waiting'],type:'task',mode:['board']})}):null},
  held(o){return o.held.length?section('held','보류',o.held.length,rows(o.held),{more:toList({status:['held']})}):null},
  groups(o){
    const max=o.groupLimit.max
    return o.groups.length?section('groups','과제',max?'진행 '+o.groupLimit.busy+' / 최대 '+max:o.groups.length,rows(o.groups),{more:()=>go({view:'groups'})}):null
  },
  schedules(o){return o.schedules.length?section('schedules','예약',null,h('div.rows',{role:'list'},o.schedules.map(scheduleRow)),{more:()=>go({view:'schedules'})}):null},
  done(o){return o.done.length?section('done','최근 완료',o.counts.done,rows(o.done),{more:toList({status:['done','canceled']})}):null}
}
pages.home={
  title:()=>'현황판',
  load:(r,p)=>loadBoard(p),
  touches:loud,
  draw(){
    const o=P.over,empty=!o.next.length&&!o.shown?.items.length&&!o.active.length&&!o.done.length&&!o.held.length&&!o.groups.length&&!o.attention.held.length
    return [quickAdd(),empty&&h('div.box.hello',{},h('strong',{},'제목만 적으면 시작할 수 있습니다'),small('역할, 자동 배정과 승인은 필요할 때 설정에서 켭니다.'),h('div.actions',{},button('쓰는 방식 고르기',()=>go({view:'settings',area:'preset'})))),
      h('div.board',{},(o.sections||[]).map(k=>(!empty||k==='attention')&&parts[k]?.(o)))]
  }
}

// The list. Everything it can be asked for is one filter, and a saved view is a named filter.
const PAGE=50
const ready=[['열린 작업',{open:true}],['검토함',{review:true}],['완료 이력',{status:['done','canceled']}],['확인 전 결과',{unseen:true}],['전체',{}]]
const dates=(v,end)=>/^\d{4}-/.test(v||'')?+new Date(v+(end?'T23:59:59.999':'T00:00')):v||undefined
const query=f=>({...f,...(f.from?{from:dates(f.from)}:{}),...(f.to?{to:dates(f.to,true)}:{})})
const sameFilter=(a,b)=>JSON.stringify(Object.entries(a||{}).sort())===JSON.stringify(Object.entries(b||{}).sort())
const refine=(f,k,v)=>{const {[k]:_,...rest}=f;return v===undefined||v===''||v===null||v===false||Array.isArray(v)&&!v.length?rest:{...rest,[k]:v}}
function useFilter(f){P.ui.list={...P.ui.list,filter:f,at:0};P.chosen?.clear();keep();load(true);draw()}
const saveViews=(value,done)=>act('settings.set',{key:'views',value,here:true},{id:'views',at:'views',done})
function filterForm(f){
  const set=(k,v)=>useFilter(refine(f,k,v)),many=(k,list)=>{const now=[f[k]??[]].flat();return h('div.checks',{},list.map(([v,t])=>check(t,now.includes(v),on=>set(k,on?[...now,v]:now.filter(x=>x!==v)))))}
  const words=(k,label)=>{const key='filter:'+k,save=()=>{const v=written(key,f[k]||'').trim();forget(key);set(k,v)};return h('input',{type:'text',key,'aria-label':label,value:written(key,f[k]||''),oninput:e=>write(key,e.currentTarget.value,f[k]||''),onchange:save,onkeydown:e=>{if(e.key==='Enter'&&!e.isComposing)save()}})}
  const kinds=[...new Set([...(setting('kinds')||[]),...(setting('categories')||[])])],span=!f.from?'':/^\d+d$/.test(f.from)&&!f.to?f.from:'own'
  return h('div.box.filters',{},
    line('글',words('text','제목, 설명, 결과의 글')),
    line('상태',many('status',Object.entries(statusNames))),
    line('구분',pick('작업 또는 과제',[['','모두'],['task','작업'],['group','과제']],f.type,v=>set('type',v))),
    line('과제',pick('소속 과제',groupChoices().map(([v,t])=>[v,v===''?'모두':t]),f.group,v=>set('group',v?+v:''))),
    roles().length>0&&line('역할',many('role',roles().map(r=>[r,r]))),
    kinds.length>0&&line('종류',pick('종류',[['','모두'],...kinds.map(k=>[k,k])],f.category?.[0],v=>set('category',v?[v]:''))),
    line('우선순위',pick('우선순위',[['','모두'],...[2,1,0,-1,-2].map(v=>[v,priorityNames[v]])],f.priority?.[0],v=>set('priority',v===''?'':[+v]))),
    line('실행 방식',many('mode',Object.entries(modeNames))),
    line('담당',words('owner','담당 세션, 모델이나 실행 주체')),
    line('태그',h('input',{type:'text',list:'tags','aria-label':'태그',value:f.tag||'',onchange:e=>set('tag',e.currentTarget.value.trim())}),h('datalist',{id:'tags'},(P.data?.tags||[]).map(t=>h('option',{value:t.name})))),
    line('기간',h('div.pair',{},pick('기간 기준',{updated:'바뀐 때',created:'등록한 때',finished:'끝난 때'},f.by||'updated',v=>set('by',v==='updated'?'':v)),
      pick('기간',[['','전체'],['7d','최근 7일'],['30d','최근 30일'],['90d','최근 90일'],['own','직접 정하기']],span,v=>{const {from,to,...rest}=f;useFilter(v==='own'?{...rest,from:localDay(Date.now()-7*86400000),to:localDay(Date.now())}:v?{...rest,from:v}:rest)}))),
    span==='own'&&line('',h('div.pair',{},h('input',{type:'date','aria-label':'부터',value:f.from,onchange:e=>set('from',e.currentTarget.value)}),h('input',{type:'date','aria-label':'까지',value:f.to||'',onchange:e=>set('to',e.currentTarget.value)}))),
    line('모아 보기',h('div.checks',{},[['open','끝나지 않은 것'],['review','검토가 필요한 것'],['unseen','결과 확인 전'],['overdue','기한이 지난 것']].map(([k,t])=>check(t,!!f[k],on=>set(k,on))))),
    line('순서',pick('순서',[['','상황에 맞게'],['next','실행 순서'],['recent','최근 바뀐 순'],['created','최근 등록 순'],['finished','최근 끝난 순'],['number','번호 순']],f.sort,v=>set('sort',v))),
    line('보기로 저장',h('div.pair',{},input('view:name','저장할 보기 이름',{placeholder:'이름',maxlength:60}),button('저장',()=>{
      const title=written('view:name').trim(),views=setting('views')||[]
      if(title)saveViews([...views.filter(v=>v.name!==title),{name:title,filter:f,favorite:views.find(v=>v.name===title)?.favorite??true}],'보기를 저장했습니다.').then(r=>{if(r)forget('view:name')}).then(draw)
    },{busy:busy('views')})),problem('views')))
}
pages.list={
  title:()=>'작업 목록',
  async load(r,p){
    const f=p.ui.list.filter||{},open=p.ui.filters
    const [list,,tags]=await Promise.all([call('list',{...query(f),limit:PAGE,offset:p.ui.list.at||0},p),loadGroups(p),open?call('tags',{},p):[]])
    return {...list,tags}
  },
  touches:(c)=>loud(c)||c.kinds.includes('tagged'),
  draw(d){
    const {filter:f={},at=0}=P.ui.list,views=setting('views')||[],now=views.find(v=>sameFilter(v.filter,f)),names=[...ready.map(([n,x])=>({name:n,filter:x})),...views.filter(v=>v.favorite)]
    const chosen=P.choose?(P.chosen??=new Set()):undefined
    return [quickAdd(typeof f.group==='number'?f.group:undefined),
      h('div.chips',{role:'group','aria-label':'보기'},names.map(v=>h('button.chip',{type:'button',key:'view:'+v.name,'aria-pressed':String(sameFilter(v.filter,f)),onclick:()=>useFilter(v.filter)},v.name)),
        views.some(v=>!v.favorite)&&pick('저장한 보기',[['','저장한 보기'],...views.filter(v=>!v.favorite).map(v=>[v.name,v.name])],now&&!now.favorite?now.name:'',v=>v&&useFilter(views.find(x=>x.name===v).filter))),
      h('div.toolbar',{},button('필터'+(Object.keys(f).length?' '+Object.keys(f).length:''),()=>{P.ui.filters=!P.ui.filters;draw();if(P.ui.filters)load(true)},{'aria-expanded':String(!!P.ui.filters),ico:'down'}),
        now&&button(now.favorite?'즐겨찾기 해제':'즐겨찾기',()=>saveViews(views.map(v=>v===now?{...v,favorite:!v.favorite}:v)),{ico:'star'}),
        now&&sure('view:'+now.name,'보기 삭제','저장한 보기를 지울까요?',()=>saveViews(views.filter(v=>v!==now),'보기를 지웠습니다. 작업은 그대로입니다.')),
        h('span.push'),button(P.choose?'선택 끝':'여러 개 선택',()=>{P.choose=!P.choose;P.chosen=new Set();P.bulk=null;draw()},{'aria-pressed':String(!!P.choose)})),
      P.ui.filters&&filterForm(f),
      d&&(d.items.length?rows(d.items,{chosen}):h('p.empty',{},Object.keys(f).length?'조건에 맞는 작업이 없습니다.':'등록한 작업이 없습니다.')),
      d&&pager(at,d.items.length,d.total,v=>{P.ui.list.at=v;P.reach={top:0};load(true)}),
      P.choose&&bulkBar(d?.items||[])]
  }
}
const pager=(at,shown,total,to)=>total>PAGE||at>0?h('nav.pager',{'aria-label':'쪽'},button('이전',()=>to(Math.max(0,at-PAGE)),{busy:!at}),small(total?(at+1)+'–'+(at+shown)+' / '+total:'없음'),button('다음',()=>to(at+PAGE),{busy:at+shown>=total})):null

// Many cards at once. What changes and for which ones is shown before anything is sent.
const bulkKinds={priority:'우선순위',role:'역할',group:'과제',hold:'보류',resume:'재개'}
function bulkBar(items){
  const chosen=[...(P.chosen||[])],b=P.bulk||{},set=v=>{P.bulk={...b,...v};delete P.err.bulk;draw()}
  const value={priority:()=>pick('바꿀 우선순위',[['','고르기'],...[2,1,0,-1,-2].map(v=>[v,priorityNames[v]])],b.value,v=>set({value:v,check:false})),
    role:()=>pick('바꿀 역할',[['','고르기'],['-','역할 없음'],...roles().map(r=>[r,r])],b.value,v=>set({value:v,check:false})),
    group:()=>pick('옮길 과제',[['','고르기'],['-','과제 없음'],...groupChoices().slice(1)],b.value,v=>set({value:v,check:false})),
    hold:()=>input('bulk:reason','보류 사유',{placeholder:'보류 사유'})}[b.kind]
  const complete=b.kind&&(['hold','resume'].includes(b.kind)||b.value)
  const word=b.kind==='priority'?priorityNames[b.value]:b.value==='-'?'없음':b.kind==='group'?'#'+b.value:b.value
  const names=chosen.map(n=>items.find(x=>x.number===n)).filter(Boolean)
  const run=()=>act('bulk',{items:chosen,...(b.kind==='hold'?{action:'hold',reason:written('bulk:reason')}:b.kind==='resume'?{action:'resume'}:{set:{[b.kind]:b.value==='-'?null:b.kind==='role'?b.value:+b.value}})},{id:'bulk',at:'bulk',clear:['bulk:reason']}).then(r=>{
    if(!r)return
    const no=r.result.filter(x=>x.status!=='saved'),wait=r.result.filter(x=>x.blockers)
    P.chosen=new Set(no.map(x=>x.item));P.bulk={left:[...wait.map(x=>({item:x.item,message:x.blockers.map(waitText).join(', ')})),...no]};say(r.saved-wait.length+'개에 적용했습니다.'+(wait.length?' '+wait.length+'개는 아직 기다리는 것이 있습니다.':'')+(no.length?' '+no.length+'개는 바꾸지 못했습니다.':''),{kind:no.length||wait.length?'warn':'info'})
  })
  return h('div.bulk',{role:'region','aria-label':'일괄 변경'},h('div.toolbar',{},h('strong',{},chosen.length+'개 선택'),
      button(items.length&&items.every(x=>P.chosen?.has(x.number))?'모두 해제':'이 쪽 모두',()=>{const all=items.every(x=>P.chosen.has(x.number));for(const x of items)all?P.chosen.delete(x.number):P.chosen.add(x.number);draw()}),
      pick('바꿀 것',[['','바꿀 것'],...Object.entries(bulkKinds).filter(([k])=>k!=='role'||roles().length)],b.kind,v=>set({kind:v,value:'',check:false,left:null})),value?.()),
    b.left?.length>0&&h('ul.refused',{},b.left.map(x=>h('li',{},'#'+x.item+' '+x.message))),problem('bulk'),
    b.check?h('div.confirm',{},h('p',{},'다음 '+chosen.length+'개의 '+(['hold','resume'].includes(b.kind)?'작업을 '+bulkKinds[b.kind]+'합니다.':josa(bulkKinds[b.kind],'을','를')+' 바꿉니다: '+word)),h('ul',{},names.slice(0,8).map(x=>h('li',{},'#'+x.number+' '+x.title)),chosen.length>Math.min(8,names.length)&&h('li',{},'외 '+(chosen.length-Math.min(8,names.length))+'개')),
        h('div.actions',{},button('그만두기',()=>set({check:false})),button('적용',run,{kind:'primary',key:'bulk:run',busy:busy('bulk')}))):
      h('div.actions',{},button('대상 확인',()=>set({check:true}),{kind:'primary',busy:!chosen.length||!complete})))
}

pages.groups={
  title:()=>'과제',
  async load(r,p){const all=p.ui.allGroups;return call('list',{type:'group',...(all?{}:{open:true}),limit:PAGE,offset:r.at||0,sort:all?'recent':'next'},p)},
  touches:loud,
  draw(d,r){return [h('div.toolbar',{},check('끝난 과제도 보기',!!P.ui.allGroups,v=>{P.ui.allGroups=v;load(true)}),h('span.push'),button('새 과제',()=>go({view:'new',type:'group'}),{ico:'plus'})),
    d&&(d.items.length?rows(d.items):h('p.empty',{},'과제가 없습니다. 여러 작업에 공통 목표가 있을 때 만듭니다.')),d&&pager(r.at||0,d.items.length,d.total,at=>go({view:'groups',at},{replace:true}))]}
}

// Registering with more than a title. It only registers; nothing starts.
pages.new={
  title:r=>r.type==='group'?'새 과제':'새 작업',
  async load(r,p){const [templates]=await Promise.all([call('templates',{},p),loadGroups(p)]);return {templates}},
  touches:()=>false,
  draw(d,r){
    const k='new:',type=written(k+'type',r.type||'task'),group=type==='group',val=(f,s='')=>written(k+f,s),choose=(f,label,list,s='')=>pick(label,list,val(f,s),v=>{write(k+f,v,s);draw()})
    const all=['type','title','body','criteria','role','group','category','priority','template','due','tags'].map(f=>k+f)
    const save=()=>{
      const given={type,title:val('title'),...(val('body')?{body:val('body')}:{}),...(val('criteria')?{criteria:val('criteria')}:{}),...(val('category')?{category:val('category')}:{}),...(+val('priority')?{priority:+val('priority')}:{}),...(val('due')?{due_at:val('due')}:{}),
        ...(!group&&val('role')?{role:val('role')}:{}),...(!group&&val('group',r.group||'')?{group:+val('group',r.group||'')}:{}),...(!group&&val('template')?{template:val('template')}:{}),...(val('tags')?{tags:val('tags').split(',').map(x=>x.trim()).filter(Boolean)}:{}),...(r.follows?{follows:[r.follows]}:{})}
      if(!given.title)delete given.title
      act('add',once('new',given),{at:'new',clear:[...all,'new:key']}).then(x=>{if(x&&P?.route===r)go({view:'card',item:x.number},{replace:true})})
    }
    return h('form.box.newform',{onsubmit:e=>{e.preventDefault();save()}},
      r.follows&&small('#'+r.follows+'의 후속 작업으로 이어집니다.'),
      !r.follows&&line('구분',choose('type','구분',{task:'작업',group:'과제'},r.type||'task')),
      !group&&d?.templates.length>0&&line('템플릿',choose('template','업무 템플릿',[['','쓰지 않음'],...d.templates.map(t=>[t.name,t.name])])),
      line('제목',input(k+'title','제목',{maxlength:200})),line('설명',input(k+'body','설명',{area:true,rows:4,placeholder:'목적과 범위 (선택)'})),line('완료 기준',input(k+'criteria','완료 기준',{area:true,rows:2,placeholder:'선택'})),
      !group&&line('과제',choose('group','소속 과제',groupChoices(),r.group||'')),
      !group&&roles().length>0&&line('역할',choose('role','맡을 역할',[['','정하지 않음'],...roles().map(x=>[x,x])])),
      (setting(group?'categories':'kinds')||[]).length>0&&line(group?'유형':'종류',choose('category',group?'과제 유형':'작업 종류',[['','정하지 않음'],...(setting(group?'categories':'kinds')||[]).map(x=>[x,x])])),
      line('우선순위',choose('priority','우선순위',[2,1,0,-1,-2].map(v=>[v,priorityNames[v]]),'0')),
      line('기한',h('input',{type:'datetime-local','aria-label':'기한',value:val('due'),oninput:e=>write(k+'due',e.currentTarget.value)})),
      line('태그',input(k+'tags','태그',{placeholder:'쉼표로 나눔'})),
      problem('new'),h('div.actions',{},small('쓰던 내용은 자동으로 보관합니다.'),h('span.push'),button('비우기',()=>{forget(all);draw()}),h('button.btn.primary',{type:'submit',disabled:busy('new')},'등록')))
  }
}
