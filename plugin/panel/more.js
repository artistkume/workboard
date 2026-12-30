'use strict'
// Questions and approvals, search, the queue, schedules, records and statistics.

// Answering gives information. Permitting an act is a different card with different buttons.
function questionCard(q,{inCard}={}){
  const key='answer:'+q.number,open=q.status==='open',d=written(key,{choice:null,text:''}),set=v=>{write(key,{...d,...v},{choice:null,text:''});draw()}
  const send=()=>act('answer',{question:q.number,...(d.choice?{choice:d.choice}:{}),...(d.text.trim()?{text:d.text}:{})},{at:key,clear:key,done:r=>r.status==='already'?'이미 답한 질문입니다.':'답을 보냈습니다.'})
  return h('article.ask'+(open?'.open':''),{key:'question:'+q.number,'aria-label':'질문 '+q.number},
    h('div.meta',{},icon(q.kind==='problem'?'alert':'question'),h('span.word',{},open?q.kind==='problem'?'문제 해결 필요':q.required?'답변을 기다리는 작업이 있음':'질문':q.status==='answered'?'답변함':'거둔 질문'),h('span',{},who(q.asked_by)),time(q.asked_at)),
    h('h3',{},q.title),!inCard&&q.item&&h('button.inline.of',{type:'button',onclick:()=>go({view:'card',item:q.item})},'#'+q.item+' '+q.item_title),
    q.body&&prose(q.body),q.files.map(f=>fileRow(f)),
    open&&!inCard&&q.key?.startsWith('closed:')&&h('div.actions',{},releaseButton({number:q.item})),
    open&&q.cut?h('div.actions',{},small('내용이 길어 일부만 보입니다.'),h('span.push'),button('전체 내용을 보고 답변',()=>go({view:'asks',question:q.number}))):
    open?h('form.answer',{onsubmit:e=>{e.preventDefault();send()}},
      q.choices.length>0&&h('div.choices',{role:'radiogroup','aria-label':'선택지'},q.choices.map((c,i)=>h('label.choice'+(q.recommend===i+1?'.rec':''),{},h('input',{type:'radio',name:key,checked:d.choice===i+1,onchange:()=>set({choice:i+1})}),h('span',{},c,q.recommend===i+1&&h('span.recword',{},icon('star'),'추천'),q.recommend===i+1&&q.why&&small(q.why))))),
      h('textarea',{key:'f:'+key,'aria-label':'답변',rows:2,placeholder:q.choices.length?'덧붙일 말 (선택)':'답을 적어 주세요',value:d.text,oninput:e=>set({text:e.currentTarget.value}),onkeydown:e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();send()}}}),
      problem(key),h('div.actions',{},tool('먼저 보기','up',()=>act('question.arrange',{question:q.number,priority:q.priority+1},{id:key+'p'})),button(q.archived?'보관 풀기':'보관',()=>act('question.arrange',{question:q.number,archived:!q.archived},{id:key+'a',done:q.archived?'목록에 다시 보입니다.':'목록에서 숨겼습니다. 답변을 기다리는 작업은 그대로 기다립니다.'})),d.choice&&button('선택 취소',()=>set({choice:null})),h('span.push'),
        h('button.btn.primary',{type:'submit',disabled:busy(key)||!d.choice&&!d.text.trim()},'답변 보내기'))):
      q.status==='answered'&&h('div.answered',{},h('b',{},'답변 '),q.choice&&h('p',{},q.choices[q.choice-1]),q.answer&&prose(q.answer),small(who(q.answered_by)+', '+when(q.answered_at))))
}
function approvalCard(a,{inCard}={}){
  const key='decide:'+a.number,open=['pending','held'].includes(a.status)
  const decide=(decision,done)=>()=>act('approval.decide',{approval:a.number,decision,note:written(key)},{at:key,clear:key,done:r=>r.message||(r.status==='already'?'이미 결정한 요청입니다.':done)})
  return h('article.ask.permit'+(open?'.open':''),{key:'approval:'+a.number,'aria-label':'승인 요청 '+a.number},
    h('div.meta',{},icon('approval'),h('span.word',{},pointNames[a.point]+' 승인'+(a.status==='pending'?' 필요':', '+approvalNames[a.status])),h('span',{},who(a.requested_by)),time(a.requested_at)),
    !inCard&&a.item&&h('button.inline.of',{type:'button',onclick:()=>go({view:'card',item:a.item})},'#'+a.item+' '+a.item_title),
    h('dl.plain',{},a.action&&[h('dt',{},'행위'),h('dd',{},a.action)],a.target&&[h('dt',{},'대상'),h('dd',{},a.target)],a.why&&[h('dt',{},'이유'),h('dd',{},prose(a.why))]),
    h('div.permitbody',{tabindex:0,role:'region','aria-label':'승인받을 내용 전체'},prose(a.content.replace(/\n{3,}/g,'\n\n').trim())),a.files.map(f=>fileRow(f)),
    open&&a.cut?h('div.actions',{},small('내용이 길어 일부만 보입니다.'),h('span.push'),button('전체 내용을 보고 결정',()=>go({view:'asks',approval:a.number}))):
    open?h('div.decide',{},small(a.point==='start'?'승인하면 이 내용으로 작업을 시작할 수 있습니다.':a.point==='complete'?'승인하면 이 결과로 작업을 완료합니다.':'승인하면 이 대상과 내용으로 한 번만 실행할 수 있습니다.'),
      input(key,'의견',{area:true,rows:1,placeholder:'의견 (선택)'}),problem(key),
      h('div.actions',{role:'group','aria-label':'승인 결정'},button('반려',decide('rejected','반려했습니다.'),{kind:'danger',busy:busy(key)}),button('보류',decide('held','결정을 보류했습니다. 실행하지 않습니다.'),{busy:busy(key)}),h('span.push'),button('승인',decide('approved','승인했습니다.'),{kind:'primary',ico:'approval',busy:busy(key)}))):
      small([approvalNames[a.status],a.decided_by&&who(a.decided_by),a.decided_at&&when(a.decided_at),a.used_at&&'실행 '+when(a.used_at),a.result].filter(Boolean).join(', ')),!open&&a.note&&prose(a.note))
}
pages.asks={
  title:()=>'질문과 승인',
  async load(r,p){
    const all=!!r.all,[questions,approvals]=await Promise.all([call('questions',{status:all?'all':'open',archived:all,limit:all?30:100,offset:r.at||0},p),call('approvals',{status:all?'all':'open',limit:all?30:50,offset:r.at||0},p)])
    // Something opened from a notice may be settled already. It is shown all the same.
    const find=async(list,n,name)=>n&&!list.some(x=>x.number===n)?await call(name,{number:n},p):[]
    // A decision is made on the whole text, never on its beginning.
    const whole=async(list,name)=>{const out=[];for(const x of list)out.push(x.cut?(await call(name,{number:x.number},p))[0]:x);return out}
    return {questions:await whole([...await find(questions,r.question,'questions'),...questions],'questions'),approvals:await whole([...await find(approvals,r.approval,'approvals'),...approvals],'approvals')}
  },
  touches:c=>c.kinds.some(k=>/^(question|approval|problem|status|edited|attached)/.test(k)),
  draw(d,r){
    const at=r.at||0,tab=(all,label)=>h('button.chip',{type:'button','aria-pressed':String(!!r.all===all),onclick:()=>go({view:'asks',all},{replace:true})},label)
    if(!d)return null
    const first=(list,n)=>[...list].sort((a,b)=>(b.number===n)-(a.number===n)),q=first(d.questions,r.question),a=first(d.approvals,r.approval)
    const settled=[...d.questions.map(x=>[x.asked_at,questionCard(x)]),...d.approvals.map(x=>[x.requested_at,approvalCard(x)])].sort((x,y)=>y[0]-x[0]).map(x=>x[1])
    return [h('div.chips',{role:'group','aria-label':'보기'},tab(false,'기다리는 것'),tab(true,'지난 것까지')),
      !d.questions.length&&!d.approvals.length&&h('p.empty',{},'기다리는 질문이나 승인이 없습니다.'),
      r.all?settled:r.approval?[...a.map(x=>approvalCard(x)),...q.map(x=>questionCard(x))]:[...q.map(x=>questionCard(x)),...a.map(x=>approvalCard(x))],
      r.all&&(at>0||d.questions.length===30||d.approvals.length===30)&&h('nav.pager',{'aria-label':'쪽'},button('이전',()=>go({...r,at:Math.max(0,at-30)},{replace:true}),{busy:!at}),button('다음',()=>go({...r,at:at+30},{replace:true}),{busy:d.questions.length<30&&d.approvals.length<30}))]
  }
}

const hitNames={item:'작업과 과제',record:'기록',question:'질문',approval:'승인',file:'자료',event:'진행 이력'}
pages.search={
  title:()=>'검색',
  load:(r,p)=>r.text?call('search',{text:r.text,limit:30,offset:r.at||0,...(r.kind?{kinds:[r.kind]}:{})},p):null,
  touches:()=>false,
  draw(d,r){
    const run=()=>{const text=written('search',r.text||'').trim();forget('search');go({view:'search',text,kind:r.kind},{replace:true});P.reach={focus:'f:search'}}
    const to=x=>x.kind==='question'?{view:'asks',question:x.number}:x.kind==='approval'?{view:'asks',approval:x.number}:x.kind==='record'?{view:'records',text:x.title}:{view:'card',item:x.item}
    return [h('form.searchbar',{role:'search',onsubmit:e=>{e.preventDefault();run()}},icon('search'),input('search','검색어나 번호',{start:r.text||'',type:'search',placeholder:'작업, 기록, 질문, 자료 이름',onenter:run,enterkeyhint:'search'}),h('button.btn.primary',{type:'submit'},'찾기')),
      h('div.chips',{role:'group','aria-label':'찾을 곳'},[['','모두'],...Object.entries(hitNames)].map(([k,t])=>h('button.chip',{type:'button','aria-pressed':String((r.kind||'')===k),onclick:()=>go({view:'search',text:r.text,kind:k||undefined},{replace:true})},t))),
      !r.text?h('p.empty',{},'이 프로젝트의 작업판에 기록된 것에서 찾습니다.'):d&&(d.hits.length?h('div.rows',{role:'list'},d.hits.map((x,i)=>h('div.line',{role:'listitem',key:'hit:'+x.kind+(x.number??i)},h('button.row',{type:'button','data-nav':true,disabled:x.kind==='file'&&!x.item,onclick:()=>go(to(x))},
        h('span.glyph'+(x.kind==='item'?'.'+x.status:''),{},icon(x.kind==='item'?x.status:{record:'edit',question:'question',approval:'approval',file:'file',event:'clock'}[x.kind])),
        h('span.main',{},h('span.title',{},x.number&&h('span.num',{},'#'+x.number+' '),marked(x.title,r.text)),x.text&&h('span.hit',{},marked(x.text,r.text)),h('span.meta',{},hitNames[x.kind],x.kind==='item'?h('span.word',{},statusNames[x.status]):x.kind==='record'?h('span',{},recordNames[x.status]):null,x.kind!=='item'&&x.item&&h('span',{},'#'+x.item))),time(x.at))))):h('p.empty',{},'찾은 것이 없습니다.')),
      d&&(d.more||r.at>0)&&h('nav.pager',{'aria-label':'쪽'},button('이전',()=>go({...r,at:Math.max(0,(r.at||0)-30)},{replace:true}),{busy:!r.at}),button('다음',()=>go({...r,at:(r.at||0)+30},{replace:true}),{busy:!d.more})),
      r.text&&button('작업 목록에서 조건 더하기',toList({text:r.text}))]
  }
}

pages.queue={
  title:()=>'실행 대기열',
  async load(r,p){
    const optional=(name)=>call(name,{},p).catch(err=>{if(err===STALE)throw err;return null})
    const [asked,active,status]=await Promise.all([call('list',{status:['waiting','held'],mode:'auto',type:'task',sort:'next',limit:PAGE,offset:r.at||0},p),call('list',{status:['active'],type:'task',limit:100,count:false},p),optional('assign.status')])
    return {...asked,active:active.items,status}
  },
  touches:loud,
  draw(d,r){
    const u=uses(),st=d?.status,seat=st?.roles||[],to=(key,label)=>h('button.inline',{type:'button',onclick:()=>go({view:'settings',key})},label)
    const plain=x=>{
      const s=seat.find(y=>y.role===x.role)
      return x.run&&!['auto','now'].includes(x.origin)?'맡은 담당이 있음':!u.automatic?'자동 배정이 꺼져 있음':u.paused&&!x.request?'자동 배정이 멈춰 있음':s?.full[x.request==='extra'?'extra':'auto']||'시작할 수 있음'
    }
    return [h('div.toolbar',{},u.automatic?[pauseButton(),h('label.inlinefield',{},small('속도'),speedPick()),check('자리 비움',u.away,v=>act('settings.set',{key:'away',value:v},{id:'away'}))]:[small('이 PC에서 자동 배정이 꺼져 있습니다.'),button('설정 열기',()=>go({view:'settings',key:'automatic'}))]),
      u.automatic&&u.paused&&h('p.notewarn',{},icon('pause'),'새 자동 배정을 멈췄습니다. 직접 재개할 때까지 유지됩니다.'),
      seat.length>0&&h('p.note',{},st.limitHere?'프로젝트 전체 실행 '+st.busy+' / '+st.limitHere+'. 모든 역할의 자동 배정과 지금 실행을 합한 수입니다.':'프로젝트 전체의 제한은 없습니다.',' 이 PC에서는 모든 프로젝트를 합해 '+st.limit+'개까지 실행합니다. ',to('limitHere','프로젝트 수 설정'),to('limit','PC 전체 수 설정')),
      seat.length>0&&h('div.seats',{},seat.map(s=>h('div.seat',{key:'seat:'+s.role},h('b',{},s.role),small(s.ready?'실행 '+s.busy+' / '+s.auto+(s.max!==null&&s.max!==s.auto?' · 설정 최대 '+s.max:'')+(s.waiting?', 대기 '+s.waiting:''):'실행 방법을 정하지 않음'),
        s.ready&&s.why.length>0&&[small(limitText(st,s)),h('div',{},s.why.map(w=>to(w.key,w.key==='executors'?'폴더 설정':'속도별 수 설정')))]))),
      d&&[section('q-active','실행 중',d.active.length,d.active.length?rows(d.active):h('p.empty',{},'실행 중인 작업이 없습니다.')),
        section('q-next','시작할 순서',d.total,d.items.length?rows(d.items.map(x=>({...x,waits:x.waits?.length||x.unassigned?x.waits:[{kind:'idle',text:plain(x)}]}))):h('p.empty',{},'자동으로 실행할 작업이 없습니다. 카드의 실행 조건에서 자동 배정을 고릅니다.')),
        pager(r.at||0,d.items.length,d.total,at=>go({view:'queue',at},{replace:true}))],
      fold('folders','작업 폴더 확인',()=>[small('저장하지 않은 변경이 있는지 지금 한 번 확인합니다.'),button('확인',()=>act('folders',{},{id:'folders'}).then(x=>{if(x&&P){P.checked=x;draw()}}),{busy:busy('folders')}),
        P.checked?.map(f=>h('div',{},f.role&&role(f.role),' ',f.folder,small(f.dirty===null?' 확인하지 못함':f.dirty?' 저장하지 않은 변경 '+f.count+'개':' 변경 없음')))])]
  }
}

const days=['일','월','화','수','목','금','토']
const ruleText=r=>r.at?when(r.at):r.every?(r.every%1440?r.every%60?r.every+'분':r.every/60+'시간':r.every/1440+'일')+'마다':r.date?'매달 '+r.date+'일 '+r.time:(r.days?r.days.map(d=>days[d]).join(', ')+'요일 ':'매일 ')+r.time
const missedNames={skip:'건너뛰기',latest:'최근 1회 실행',all:'모두 실행',ask:'확인 후 실행'},jobNames={task:'작업',backup:'백업',verify:'백업 검증',command:'명령'}
const lastWords={started:'시작함',done:'완료',failed:'실패',skipped:'건너뜀',ask:'확인 필요'}
const took=ms=>ms<1000?'1초 미만':ms<60000?Math.floor(ms/1000)+'초':span(ms)
// How the last round went. The work of a task is told on its card, so here only that it began.
const lastRun=({job,last:l})=>h('span',{},'지난번 '+when(l.at)+' '+(job==='command'&&l.status==='started'?'실행 중':lastWords[l.status])+(l.ended_at&&l.status!=='skipped'?', '+took(l.ended_at-l.at)+' 걸림':''))
// Those a command may run as: the rules are those of the operation.
const commandRoles=()=>Object.entries(setting('executors')||{}).filter(([,x])=>x.use==='script'&&!['new','fixed'].includes(x.folder)).map(([r])=>r)
const scheduleRow=s=>h('div.line'+(s.asks?'.need':'')+(s.enabled?'':'.closed'),{key:'plan:'+s.id,role:'listitem'},h('div.rowbar',{},h('button.row',{type:'button','data-nav':true,onclick:()=>go({view:'schedules',id:s.id})},h('span.glyph'+(s.asks?'.need':''),{},icon(s.asks?'alert':'calendar')),
  h('span.main',{},h('span.title',{},s.name),h('span.meta',{},s.asks?h('span.word',{},'놓친 예약 '+s.asks+'회'):!s.enabled&&h('span.word',{},'꺼짐'),h('span',{},ruleText(s.rule)),s.last&&lastRun(s))),s.next_at&&h('time',{},when(s.next_at)))))
pages.schedules={
  title:()=>'예약',
  async load(r,p){const [list]=await Promise.all([call('schedules',{limit:200},p),loadGroups(p)]);return list},
  touches:c=>c.kinds.some(k=>k.startsWith('schedule')),
  draw(d,r){
    if(!d)return null
    const s=d.find(x=>x.id===r.id)
    return [!uses().automatic&&h('p.note',{},'예약은 자동 배정을 켠 PC에서만 실행합니다. ',button('설정 열기',()=>go({view:'settings',key:'automatic'}))),
      h('div.toolbar',{},h('span.push'),button('새 예약',()=>go({view:'schedules',id:'new'},{replace:!r.id}),{ico:'plus'})),
      (s||r.id==='new')&&scheduleForm(s),
      d.length?h('div.rows',{role:'list'},d.map(scheduleRow)):r.id!=='new'&&h('p.empty',{},'예약이 없습니다.')]
  }
}
function scheduleForm(s){
  const k='schedule:'+(s?.id||'new'),rule=s?.rule||{time:'09:00'}
  const first={name:s?.name||'',job:s?.item?'item':s?.job||P.route.job||'task',title:s?.template.title||'',body:s?.template.body||'',role:s?.template.role||'',item:s?.item?String(s.item):'',type:rule.at?'at':rule.every?'every':rule.date?'date':'time',at:rule.at||'',every:rule.every||60,time:rule.time||'09:00',days:rule.days||[],date:rule.date||1,missed:s?.missed||'latest'}
  const v=written(k,first),set=x=>{write(k,{...v,...x},first);draw()},text=(f,label,rest={})=>h(rest.area?'textarea':'input',{type:rest.area?undefined:'text',key:'f:'+k+f,'aria-label':label,value:v[f],oninput:e=>set({[f]:e.currentTarget.value}),...rest,area:undefined})
  const save=()=>{
    const next={at:{at:v.at},every:{every:+v.every},time:{time:v.time,...(v.days.length?{days:[...v.days].sort()}:{})},date:{time:v.time,date:+v.date}}[v.type],changed=!s||JSON.stringify(next)!==JSON.stringify(s.rule)
    act('schedule.save',{...(s?{id:s.id}:{}),name:v.name||(v.job==='command'?v.role:v.title)||jobNames[v.job]||'예약',job:v.job==='item'?'task':v.job,...(v.job==='item'?{item:v.item}:v.job==='command'?{template:{role:v.role||null}}:v.job==='task'?{template:{...s?.template,title:v.title,body:v.body,role:v.role||null}}:{}),...(changed?{rule:next}:{}),missed:v.missed},{at:k,clear:k,done:r=>'예약했습니다.'+(r.next_at?' 다음 실행은 '+when(r.next_at)+'입니다.':'')}).then(r=>{if(r&&P)go({view:'schedules'},{replace:true})})
  }
  return h('form.box',{key:k,onsubmit:e=>{e.preventDefault();save()}},h('strong',{},s?s.name:'새 예약'),
    s?.asks>0&&h('div.why.need',{},h('strong',{},'실행하지 못한 회차가 '+s.asks+'회 있습니다'),h('div.rows',{},(s.asked||[]).map(at=>h('div.actions',{key:'due'+at},small(when(at)),h('span.push'),button('건너뛰기',()=>act('schedule.missed',{id:s.id,due_at:at,run:false},{id:k+at,done:'건너뛰었습니다.'})),button('실행',()=>act('schedule.missed',{id:s.id,due_at:at,run:true},{id:k+at,done:'실행을 시작합니다.'}))))),h('div.actions',{},button('모두 건너뛰기',()=>act('schedule.missed',{id:s.id,run:false},{id:k+'m',done:'건너뛰었습니다.'})),button('모두 실행',()=>act('schedule.missed',{id:s.id,run:true},{id:k+'m',done:'실행을 시작합니다. 필요한 승인은 그대로 받습니다.'}),{kind:'primary',busy:busy(k+'m')}))),
    line('할 일',pick('할 일',{task:'새 작업 만들기',item:'있는 작업 실행',command:'명령만 실행',backup:'백업',verify:'백업 검증'},v.job,x=>set({job:x,...(x==='command'?{role:commandRoles().includes(v.role)?v.role:'',missed:v.missed==='skip'?'skip':'latest'}:{})}),{disabled:!!s?.item})),
    v.job==='task'&&[line('작업 제목',text('title','작업 제목',{maxlength:200})),line('설명',text('body','작업 설명',{area:true,rows:2})),roles().length>0&&line('역할',pick('역할',[['','정하지 않음'],...roles().map(r=>[r,r])],v.role,x=>set({role:x})))],
    v.job==='command'&&line('역할',pick('역할',[['','고르세요'],...commandRoles().map(r=>[r,r])],v.role,x=>set({role:x})),small(commandRoles().length?'작업을 만들지 않고 이 역할에 정한 명령을 실행합니다.':'실행 환경 설정에서 실행 방법이 스크립트인 역할을 먼저 만드세요.')),
    v.job==='item'&&line('작업 번호',text('item','작업 번호',{placeholder:'#번호',readonly:!!s?.item})),
    line('이름',text('name','예약 이름',{placeholder:'비우면 제목을 씁니다',maxlength:120})),
    line('언제',pick('반복',{at:'한 번',time:'매일이나 요일마다',date:'매달',every:'일정한 간격'},v.type,x=>set({type:x}))),
    line('',v.type==='at'?h('input',{type:'datetime-local','aria-label':'시각',value:v.at,oninput:e=>set({at:e.currentTarget.value})}):v.type==='every'?h('div.pair',{},h('input',{type:'number',min:5,'aria-label':'간격(분)',value:v.every,oninput:e=>set({every:e.currentTarget.value})}),'분마다'):
      h('div.pair',{},v.type==='date'&&[h('input',{type:'number',min:1,max:31,'aria-label':'날짜',value:v.date,oninput:e=>set({date:e.currentTarget.value})}),'일'],h('input',{type:'time','aria-label':'시각',value:v.time,oninput:e=>set({time:e.currentTarget.value})}))),
    v.type==='time'&&line('요일',h('div.checks',{},[1,2,3,4,5,6,0].map(n=>check(days[n],v.days.includes(n),on=>set({days:on?[...v.days,n]:v.days.filter(x=>x!==n)}))),small('고르지 않으면 매일'))),
    line('놓쳤을 때',pick('놓친 회차',v.job==='command'?{skip:missedNames.skip,latest:missedNames.latest}:missedNames,v.missed,x=>set({missed:x}))),
    s?.last?.note&&['failed','skipped'].includes(s.last.status)&&line('지난 결과',small(s.last.note)),
    problem(k),h('div.actions',{},s&&(s.enabled?button('끄기',()=>act('schedule.stop',{id:s.id},{id:k,done:'예약을 껐습니다. 만든 작업은 남습니다.'})):button('켜기',()=>act('schedule.save',{id:s.id,enabled:true},{id:k,done:'다음 회차부터 실행합니다.'}))),h('span.push'),button('닫기',()=>go({view:'schedules'},{replace:true})),h('button.btn.primary',{type:'submit',disabled:busy(k)},'저장')))
}


pages.records={
  title:()=>'기록',
  load:(r,p)=>call('records',{...(r.type?{type:r.type}:{}),...(r.text?{text:r.text}:{}),current:!!r.current,limit:30,offset:r.at||0},p),
  touches:c=>c.kinds.includes('record'),
  draw(d,r){
    const set=x=>go({...r,at:0,...x},{replace:true}),k='newrecord',type=written(k+':type','decision')
    const save=()=>act('record',once(k,{type,title:written(k+':title'),body:written(k)}),{at:k,clear:[k,k+':title',k+':type',k+':key'],done:'기록했습니다.'})
    return [h('div.toolbar',{},pick('기록 유형',[['','모든 유형'],...Object.entries(recordNames)],r.type,v=>set({type:v||undefined})),h('input',{type:'search','aria-label':'기록에서 찾기',placeholder:'찾을 글',value:r.text||'',onchange:e=>set({text:e.currentTarget.value.trim()||undefined})}),check('대체된 것 빼기',!!r.current,v=>set({current:v}))),
      fold('newrecord','새 기록',()=>[h('div.pair',{},pick('유형',recordNames,type,v=>{write(k+':type',v,'decision');draw()}),input(k+':title','기록 제목',{placeholder:'제목 (선택)',maxlength:200})),input(k,'기록 내용',{area:true,rows:3,placeholder:'내용'}),problem(k),h('div.actions',{},button('기록',save,{kind:'primary',busy:busy(k)||!written(k).trim()}))]),
      d&&(d.length?d.map(x=>h('article.record',{key:'record:'+x.number},h('div.meta',{},h('span.word',{},recordNames[x.type]),h('span',{},'#'+x.number),h('span',{},who(x.author)),time(x.at)),x.title&&h('h3',{},x.title),prose(x.body),
        x.item&&h('button.inline',{type:'button',onclick:()=>go({view:'card',item:x.item})},'작업 #'+x.item),x.replaces&&small(josa('#'+x.replaces,'을','를')+' 대체'),x.replaced_by&&h('span.late',{},josa('#'+x.replaced_by,'이','가')+' 대체함'))):h('p.empty',{},'기록이 없습니다.')),
      d&&(r.at>0||d.length===30)&&h('nav.pager',{'aria-label':'쪽'},button('이전',()=>set({at:Math.max(0,(r.at||0)-30)}),{busy:!r.at}),button('다음',()=>set({at:(r.at||0)+30}),{busy:d.length<30}))]
  }
}

// Counted only when asked for, from the recorded changes.
pages.stats={
  title:()=>'통계',
  load:async(r,p)=>{await loadGroups(p);return P.data||null},
  touches:()=>false,
  draw(d,r){
    const f=P.ui.stats||{days:30},set=x=>{P.ui.stats={...f,...x};draw()}
    const run=()=>act('stats',{days:f.days,...(f.group?{group:+f.group}:{}),...(f.role?{role:[f.role]}:{}),...(f.category?{category:[f.category]}:{})},{id:'stats'}).then(s=>{if(s&&P?.route===r){P.data=s;draw()}})
    const cell=(k,v)=>h('div.stat',{},small(k),h('b',{},v)),ms=v=>v?span(v):'없음'
    return [h('div.toolbar',{},pick('기간',{7:'최근 7일',30:'최근 30일',90:'최근 90일',365:'최근 1년'},f.days,v=>set({days:+v})),pick('과제',groupChoices().map(([v,t])=>[v,v===''?'모든 과제':t]),f.group,v=>set({group:v})),
        roles().length>0&&pick('역할',[['','모든 역할'],...roles().map(x=>[x,x])],f.role,v=>set({role:v})),pick('종류',[['','모든 종류'],...(setting('kinds')||[]).map(x=>[x,x])],f.category,v=>set({category:v})),button('집계',run,{kind:'primary',busy:busy('stats')})),
      !d?.since?h('p.empty',{},'집계를 누르면 저장된 이력에서 계산합니다.'):[
        h('div.stats',{},cell('등록',d.created||0),cell('완료',d.done||0),cell('취소',d.canceled||0),cell('지금 보류',d.held||0),cell('완료까지 평균',ms(d.average)),d.aiMs>0&&cell('AI 실행 합계',ms(d.aiMs)),d.scriptMs>0&&cell('자동화 실행 합계',ms(d.scriptMs))),
        d.roles.length>0&&h('div.scroll',{tabindex:0,role:'region','aria-label':'역할별 실행'},h('table',{},h('thead',{},h('tr',{},['역할','실행','평균 시간','배정 대기','실패'].map(t=>h('th',{scope:'col'},t)))),h('tbody',{},d.roles.map(x=>h('tr',{},h('th',{scope:'row'},x.role||'없음'),h('td',{},x.runs),h('td',{},ms(x.averageMs)),h('td',{},ms(x.averageWaitMs)),h('td',{},x.failed)))))),
        d.stuck.length>0&&h('section.part',{},h('h2',{},'보류 사유'),h('ul.reasons',{},d.stuck.map(x=>h('li',{},h('span',{},x.reason||'사유 없음'),small(x.count+'회, 작업 '+x.items+'개'))))),
        small('동시에 실행한 시간은 각각 더합니다. 기록이 없는 시간은 셈하지 않습니다.')]]
  }
}
