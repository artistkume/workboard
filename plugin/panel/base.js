'use strict'
// What every page of the panel is built from. The scripts of the panel share one scope and are
// read in the order that panel.html names them.

// Lucide shapes. See the licence in panel.html.
const shapes={
  board:'<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/>',
  down:'<path d="m6 9 6 6 6-6"/>',up:'<path d="m18 15-6-6-6 6"/>',back:'<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  question:'<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/>',
  approval:'<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  waiting:'<circle cx="12" cy="12" r="10"/>',active:'<circle cx="12" cy="12" r="10"/><path d="M12 6a6 6 0 0 1 0 12z" fill="currentColor"/>',
  held:'<circle cx="12" cy="12" r="10"/><path d="M10 15V9"/><path d="M14 15V9"/>',done:'<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  canceled:'<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',alert:'<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  clock:'<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',check:'<path d="M20 6 9 17l-5-5"/>',x:'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  star:'<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
  search:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',plus:'<path d="M5 12h14"/><path d="M12 5v14"/>',
  refresh:'<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  more:'<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  play:'<path d="m6 3 14 9-14 9z"/>',pause:'<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
  group:'<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  calendar:'<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  image:'<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  file:'<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  link:'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  commit:'<circle cx="12" cy="12" r="3"/><path d="M3 12h6"/><path d="M15 12h6"/>',
  open:'<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>'
}
const make=document.createElementNS.bind(document,'http://www.w3.org/2000/svg')
function icon(name,label){
  const svg=make('svg')
  for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':2,'stroke-linecap':'round','stroke-linejoin':'round',...(label?{role:'img','aria-label':label}:{'aria-hidden':'true'})}))svg.setAttribute(k,v)
  // Only the constants above ever go through innerHTML.
  svg.innerHTML=shapes[name]||shapes.file
  return svg
}

// Elements are made here and nowhere from text, so what people write can never become markup.
// key keeps an element in place while the page around it is drawn again.
function h(tag,props,...children){
  const [name,...classes]=tag.split('.'),el=document.createElement(name||'div')
  if(classes.length)el.className=classes.join(' ')
  const p=props||{}
  el.on={}
  for(const [k,v] of Object.entries(p)){
    if(v===undefined||v===null||v===false&&!k.startsWith('aria-')||k==='value'||k==='checked')continue
    if(k==='key')el.dataset.k=v
    else if(k.startsWith('on')){el[k]=v;el.on[k]=v}
    else if(k==='class')el.className+=' '+v
    else el.setAttribute(k,v===true&&!k.startsWith('aria-')?'':v)
  }
  put(el,children)
  if('value' in p)el.value=p.value??''
  if('checked' in p)el.checked=!!p.checked
  return el
}
function put(el,list){
  for(const c of list)Array.isArray(c)?put(el,c):c===undefined||c===null||c===false||c===''?0:el.append(c instanceof Node?c:String(c))
}
// Makes a live element like a new one. Fields that are being written in stay the same element, so
// the cursor and unfinished Korean input survive an update from outside.
function patch(a,b){
  if(a.nodeType===3){if(a.data!==b.data)a.data=b.data;return}
  for(const x of [...a.attributes])if(!b.hasAttribute(x.name))a.removeAttribute(x.name)
  for(const x of b.attributes)if(a.getAttribute(x.name)!==x.value)a.setAttribute(x.name,x.value)
  for(const k of Object.keys(a.on||{}))if(!b.on?.[k])a[k]=null
  for(const [k,v] of Object.entries(b.on||{}))a[k]=v
  a.on=b.on
  if(a.nodeName!=='TEXTAREA')patchChildren(a,b)
  if(['INPUT','TEXTAREA','SELECT'].includes(a.nodeName)&&a.type!=='file'){
    if(a.value!==b.value)a.value=b.value
    if(a.checked!==b.checked)a.checked=b.checked
  }
}
const same=(a,b)=>a.nodeType===b.nodeType&&a.nodeName===b.nodeName&&a.dataset?.k===b.dataset?.k&&a.type===b.type
function patchChildren(a,b){
  const old=new Set(a.childNodes),pairs=[...b.childNodes].map(n=>{
    for(const o of old)if(same(o,n)){old.delete(o);return [o,n]}
    return [n]
  })
  for(const o of old)o.remove()
  let at=a.firstChild
  for(const [node,next] of pairs){
    if(node===at)at=at.nextSibling
    else a.insertBefore(node,at)
    if(next)patch(node,next)
  }
}

// Words
const statusNames={waiting:'대기',active:'진행',held:'보류',done:'완료',canceled:'취소'}
const modeNames={manual:'직접 실행',auto:'자동 배정',external:'외부 자동화',board:'현황 표시만'}
const recordNames={decision:'결정',change:'변경',finding:'발견',cause:'원인',fix:'해결',warning:'주의사항',handover:'인계',result:'결과',memo:'메모'}
const priorityNames={2:'가장 먼저',1:'먼저',0:'보통','-1':'나중에','-2':'가장 나중에'}
const completionNames={explicit:'확인하고 직접 완료',auto:'소속 작업이 끝나면 자동 완료'}
const pointNames={start:'착수',action:'행위',complete:'완료'}
const approvalNames={pending:'결정 대기',held:'결정 보류',approved:'승인됨',rejected:'반려됨',replaced:'새 요청으로 바뀜'}
const fieldNames={title:'제목',body:'설명',criteria:'완료 기준',priority:'우선순위',category:'종류',group:'과제',role:'역할',mode:'실행 방식',effort:'추론 강도',escalate:'문제를 넘길 곳',needs_screen:'화면 사용',approvals:'승인 조건',completion:'과제 완료 방식',due_at:'기한',ack:'결과 확인 표시',extra:'추가 속성'}
const speedNames={slow:'느리게',normal:'보통',fast:'빠르게',custom:'직접 정한 값'}
const closed=x=>x.status==='done'||x.status==='canceled'
// The particle that fits the last sound of a word or number.
const josa=(word,after,open)=>{const t=String(word),c=t.charCodeAt(t.length-1);return t+((c>=0xac00&&c<=0xd7a3?(c-0xac00)%28:/[013678]$/.test(t))?after:open)}

const MIN=60000
function span(ms){
  const m=Math.floor(Math.max(0,ms)/MIN)
  return m<1?'1분 미만':m<60?m+'분':m<1440?Math.floor(m/60)+'시간'+(m%60?' '+m%60+'분':''):Math.floor(m/1440)+'일'+(Math.floor(m%1440/60)?' '+Math.floor(m%1440/60)+'시간':'')
}
const ago=at=>Date.now()-at<MIN?'방금':span(Date.now()-at).split(' ')[0]+' 전'
const when=at=>new Date(at).toLocaleString('ko-KR',{...(new Date(at).getFullYear()===new Date().getFullYear()?{}:{year:'numeric'}),month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const day=at=>new Date(at).toLocaleDateString('ko-KR',{month:'numeric',day:'numeric',weekday:'short'})
const two=n=>String(n).padStart(2,'0')
// The form a date field takes, in the clock of this PC.
const localDay=at=>{const d=new Date(at);return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())}
const localTime=at=>{const d=new Date(at);return localDay(at)+'T'+two(d.getHours())+':'+two(d.getMinutes())}
// Passing time is worked out here from one moment. It asks the worker for nothing.
const timeWords={ago,span:at=>span(Date.now()-at)}
const time=(at,kind='ago',before='')=>at?h('time',{'data-at':at,'data-as':kind,'data-before':before,datetime:new Date(at).toISOString(),title:when(at)},before+timeWords[kind](at)):null
let ticking
function tick(){
  clearInterval(ticking)
  ticking=undefined
  if(document.hidden)return
  const all=()=>document.querySelectorAll('time[data-at]')
  const turn=()=>{for(const t of all()){const text=t.dataset.before+timeWords[t.dataset.as](+t.dataset.at);if(t.textContent!==text)t.textContent=text}}
  turn()
  if(all().length)ticking=setInterval(turn,30000)
}

// Controls
const button=(label,onclick,{kind='',ico,key,busy,title,...rest}={})=>h('button.btn'+(kind?'.'+kind.split(' ').join('.'):''),{type:'button',key,onclick,title,disabled:busy||rest.disabled,...rest},ico&&icon(ico),label)
const tool=(label,ico,onclick,rest={})=>h('button.btn.tool',{type:'button',title:label,'aria-label':label,onclick,...rest},icon(ico))
const options=(list,value)=>{
  const rows=(Array.isArray(list)?list.map(x=>Array.isArray(x)?x:[x,x]):Object.entries(list)).map(([v,t])=>[String(v??''),t])
  // A value that is no longer offered is still shown as what is saved.
  if(!rows.some(([v])=>v===String(value??'')))rows.push([String(value??''),String(value??'')])
  return rows.map(([v,t])=>h('option',{value:v},t))
}
const pick=(label,list,value,onpick,rest={})=>h('select',{'aria-label':label,value:String(value??''),onchange:e=>onpick(e.currentTarget.value),...rest},options(list,value))
const check=(label,checked,onpick,rest={})=>h('label.check',{},h('input',{type:'checkbox',checked,onchange:e=>onpick(e.currentTarget.checked),...rest}),h('span',{},label))
const line=(name,control,...rest)=>h('div.field',{},h('span.name',{},name),h('div.control',{},control,rest))
const tag=(text,kind='')=>h('span.tag'+(kind?'.'+kind:''),{},text)
const small=(...x)=>h('small',{},...x)
const role=x=>h('span.tag.role',{'data-color':[...x].reduce((n,c)=>(n*31+c.codePointAt(0))%9,7)},x)

// Numbers and web addresses in what people wrote become buttons. The rest stays plain text.
function prose(text,cls='prose'){
  const parts=[]
  let at=0
  for(const m of String(text||'').matchAll(/https?:\/\/[^\s<>"')\]]+|(?<![\w#])#\d{1,9}\b/g)){
    parts.push(text.slice(at,m.index))
    const t=m[0]
    parts.push(t[0]==='#'?h('button.inline',{type:'button',onclick:()=>go({view:'card',item:+t.slice(1)})},t):h('button.inline',{type:'button',title:t,onclick:()=>openUrl(t)},t))
    at=m.index+t.length
  }
  parts.push(String(text||'').slice(at))
  return h('div.'+cls,{},parts)
}
function marked(text,words){
  const parts=[],low=String(text||'').toLowerCase(),w=words.toLowerCase()
  let at=0
  for(let i;w&&(i=low.indexOf(w,at))>=0;at=i+w.length)parts.push(text.slice(at,i),h('mark',{},text.slice(i,i+w.length)))
  parts.push(String(text||'').slice(at))
  return parts
}
