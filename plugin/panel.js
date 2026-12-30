'use strict'
// The frame around every page, the keyboard, and what the worker tells.
const app=document.getElementById('app')
const more=()=>[['queue','실행 대기열',uses().automatic],['schedules','예약',uses().automatic||P.over?.schedules.length>0||P.route.view==='schedules'],['records','기록',true],['stats','통계',true],['data','백업과 내보내기',true],['settings','설정',true]].filter(x=>x[2])
const waitingCount=()=>{const a=P.over?.attention;return a?a.questions.length+a.approvals.length:0}
// Shown in place of every page until the person chose what happens to the records of 3.x.
const moveCommand=()=>'node ~/.rkard-workboard/migrate.mjs plan --from "'+P.root+'"'
const moveRequest=()=>'이 프로젝트의 작업판 3.x 기록을 4.x로 옮겨 줘. 먼저 `'+moveCommand()+'`을 실행해 무엇이 옮겨지고 무엇을 정리해야 하는지 보여 줘. 내가 확인하면 plan 대신 apply로 옮기고 verify로 대조한 뒤, 계획에 나온 옛 훅, 스킬과 지침을 정리해 줘. 옛 기록은 지우지 마.'
const olderPage=()=>h('div.blank',{role:'status'},icon('board'),h('strong',{},'3.x 작업판의 기록이 있습니다'),
  small('기록은 지워지지 않았습니다. 새 작업판으로 옮기면 작업, 이력, 결정과 질문을 이어서 쓸 수 있습니다.'),
  button('AI에게 줄 요청문 복사',()=>copy(moveRequest()),{kind:'primary',key:'move'}),
  small('직접 하려면 터미널에서 실행하세요. 먼저 옮길 내용만 보여 줍니다.'),h('code',{},moveCommand()),
  sure('begin','옮기지 않고 새로 시작','빈 작업판을 만듭니다. 옛 기록은 파일로 남습니다.',()=>act('begin',{}).then(()=>loadBoard()).then(()=>load(true))))
function frame(){
  if(!P)return [h('main',{key:'empty'},h('div.blank',{},icon('board'),failed?[h('p',{role:'alert'},failed),button('다시 연결',start,{kind:'primary'})]:started?[h('strong',{},'열린 작업공간이 없습니다'),small('Orca에서 작업공간을 열면 그 프로젝트의 작업판이 나옵니다.')]:small('작업판을 불러오는 중입니다.')))]
  const r=P.route,page=pages[r.view],n=waitingCount(),tab=(view,label,count)=>h('button.tab',{type:'button',key:'tab:'+view,'aria-current':r.view===view?'page':undefined,onclick:()=>{P.menu=false;P.stack=[];go({view},{replace:true})}},label,count>0&&h('span.badge',{'aria-label':'기다리는 요청 '+count+'개'},count))
  const inMenu=more().some(x=>x[0]===r.view)
  return [h('header',{key:'head'},
      h('div.brand',{},P.stack.length>0&&tool('뒤로','back',back,{key:'back'}),h('h1',{title:P.root},P.name),h('span.push'),tool('검색 (/)','search',()=>{go({view:'search'});P.reach={focus:'f:search'};draw()},{key:'search'}),tool('새로고침','refresh',reload,{key:'refresh'})),
      h('nav.tabs',{'aria-label':'작업판 화면'},tab('home','현황'),tab('list','목록'),tab('groups','과제'),tab('asks','요청',n),
        h('button.tab',{type:'button',key:'menu','aria-expanded':String(!!P.menu),'aria-haspopup':'true','aria-current':inMenu?'page':undefined,onclick:()=>{P.menu=!P.menu;draw()}},inMenu?more().find(x=>x[0]===r.view)[1]:'더 보기',icon('down'))),
      P.menu&&h('div.menu',{role:'group','aria-label':'다른 화면'},more().map(([v,t])=>h('button',{type:'button','aria-current':r.view===v?'page':undefined,onclick:()=>{P.menu=false;P.stack=[];go({view:v},{replace:true})}},t)))),
    h('div.notices',{key:'notices','aria-live':'polite'},P.notice&&h('div.notice.'+P.notice.kind,{role:P.notice.kind==='error'?'alert':'status'},h('span',{},P.notice.text),P.notice.link&&button('열기',()=>{const to=P.notice.link;P.notice=null;go(to)}),tool('알림 닫기','x',()=>{P.notice=null;draw()}))),
    h('main',{key:'main:'+r.view+(r.item||''),'aria-busy':String(!!P.busy)},
      r.view!=='home'&&h('h2.pagetitle'+(r.view==='card'?'.num':''),{tabindex:-1,key:'title'},page.title(r)),
      P.over?.project.older?olderPage():P.broken?h('div.blank',{role:'alert'},icon('alert'),h('p',{},P.broken),button('다시 시도',open,{kind:'primary'})):
      P.fail&&!P.data?h('div.blank',{role:'alert'},icon('alert'),h('p',{},P.fail.message),button('다시 시도',()=>load(true),{kind:'primary'})):
        [P.fail&&h('p.notewarn',{role:'alert'},icon('alert'),'최신 내용을 읽지 못했습니다. 아래는 앞서 읽은 내용입니다.',button('다시 읽기',()=>load(true))),
          P.data||['search','new','stats','settings'].includes(r.view)&&P.over?page.draw(P.data,r):h('p.empty',{role:'status'},'불러오는 중입니다.')]),
    zoomView()]
}
function draw(){
  const next=h('div',{id:'app'},frame())
  patch(app,next)
  document.title=P?P.name+' 작업판':'작업판'
  const to=P?.reach
  if(to){
    const at=k=>'[data-k="'+CSS.escape(k)+'"]',found=to.focus&&(to.near&&app.querySelector(at(to.near)+' '+at(to.focus))||app.querySelector(at(to.focus))),ready=P.data||P.fail
    if(found){found.focus({preventScroll:to.top!==undefined});if(to.top===undefined)found.scrollIntoView({block:'nearest'})}
    if(to.top!==undefined&&ready)scrollTo(0,to.top)
    if(ready||found&&to.top===undefined)P.reach=null
  }
  tick()
}

addEventListener('keydown',e=>{
  if(!P||e.isComposing)return
  const typing=e.target.closest?.('input,textarea,select'),press=e.ctrlKey||e.metaKey||e.altKey
  if(e.key==='Escape'){
    if(P.zoom)P.zoom=null
    else if(P.menu)P.menu=false
    else if(P.sure||P.form)P.sure=P.form=null
    else if(typing)return e.target.blur()
    else if(P.stack.length)return back()
    else return
    return draw()
  }
  if(typing||press)return
  if(e.key==='/'){e.preventDefault();go({view:'search'});P.reach={focus:'f:search'};draw()}
  else if(e.key==='n'){const q=app.querySelector('.quickinput');if(q){e.preventDefault();q.focus()}}
  else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    const rows=[...app.querySelectorAll('[data-nav]')],at=rows.indexOf(document.activeElement)
    if(at>=0||e.key==='ArrowDown'&&document.activeElement===document.body){const next=rows[at+(e.key==='ArrowDown'?1:-1)];if(next){e.preventDefault();next.focus()}}
  }
})
addEventListener('click',e=>{if(P?.menu&&!e.target.closest('.menu,[data-k=menu]')){P.menu=false;draw()}})
// A picture on the clipboard goes to the card that is open, wherever the cursor is.
addEventListener('paste',e=>{
  const files=[...e.clipboardData?.files||[]]
  if(files.length&&!e.defaultPrevented&&P?.route.view==='card'){e.preventDefault();upload(P.route.item,files)}
})
document.addEventListener('visibilitychange',async()=>{
  if(document.hidden){flush();return tick()}
  tick()
  if(failed)return start()
  // The worker may have told something while nobody was looking.
  try{
    const now=await ask('context')
    if(now?.scope!==P?.scope)return void await turn(now)
  }catch{}
  if(P?.missed){P.missed=false;load()}
  sync()
})
addEventListener('pagehide',()=>flush())
const listen=()=>{
  const on=(name,fn)=>bridge().on(name,fn)
  on('changed',c=>{if(P&&c?.scope===P.scope&&P.rev!==undefined&&!document.hidden)apply(c)})
  on('project',c=>{turn(c)})
  on('goto',g=>{aim=g;if(P&&g?.scope===P.scope)take()})
  on('notice',n=>{
    if(!P||n?.scope!==P.scope||!n.list?.length)return
    const [x]=n.list,rest=n.list.length-1
    say(x.title+(rest?' 외 '+rest+'건':''),{link:x.item?{view:'card',item:x.item}:x.need?{view:'asks'}:undefined})
  })
}
draw()
listen()
start()
