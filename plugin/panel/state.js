'use strict'
// What the panel knows, by project, and the one way it reads and changes a board. Answers for a
// project that is no longer on the screen are dropped, and what was being written there is kept.

const bridge=()=>window.orca.plugin
const STALE=Symbol('another project')
const projects=new Map()
// P is the project on the screen, or null while no workspace is open.
let P=null,started=false,failed=''

class Refused extends Error{
  constructor({code='failed',message='처리하지 못했습니다.',details}={}){super(message);this.code=code;this.details=details||{}}
}
const hostWords={timeout:'작업판이 제때 답하지 않았습니다.',unavailable:'작업판 플러그인이 실행되고 있지 않습니다.',unknown_method:'설치된 작업판이 이 기능을 지원하지 않습니다.',too_large:'한 번에 읽기에는 너무 큽니다.'}
async function ask(name,input,timeoutMs=60000){
  try{return await bridge().request(name,input,{timeoutMs})}
  catch(err){throw new Refused({code:'host',message:(hostWords[err?.code]||'작업판에 연결하지 못했습니다.')+' 잠시 뒤 새로고침하세요.',details:{host:err?.code}})}
}
async function send(p,name,input={}){
  const r=await ask('call',{scope:p.scope,name,input})
  if(!r?.ok)throw new Refused(r?.error)
  return r.result
}
async function call(name,input,p=P){
  try{const r=await send(p,name,input);if(p!==P)throw STALE;return r}
  catch(err){throw p===P?err:STALE}
}

// What is being written, and how the pages are arranged. Kept on this PC for each project.
const vault={
  id:scope=>'workboard4:'+scope,
  async read(scope){
    try{return JSON.parse(localStorage.getItem(this.id(scope)))||{}}
    catch{try{return await window.orca.storage.get(this.id(scope))||{}}catch{return {}}}
  },
  async change(scope,fn){
    const text=v=>JSON.stringify(fn(v||{}))
    try{localStorage.setItem(this.id(scope),text(JSON.parse(localStorage.getItem(this.id(scope)))))}
    catch{try{await window.orca.storage.set(this.id(scope),JSON.parse(text(await window.orca.storage.get(this.id(scope)))))}catch{}}
  }
}
function keep(p=P){p.saving??=setTimeout(()=>flush(p),250)}
function flush(p=P){
  if(!p?.saving)return
  clearTimeout(p.saving);p.saving=undefined
  const touched=[...p.touched];p.touched.clear()
  // Another open panel may be writing something else in the same project.
  vault.change(p.scope,v=>{
    const drafts={...v.drafts}
    for(const k of touched)if(p.drafts[k])drafts[k]=p.drafts[k];else delete drafts[k]
    return {drafts,ui:{list:p.ui.list,folds:p.ui.folds,add:p.ui.add}}
  })
}
const written=(key,start='')=>P.drafts[key]?P.drafts[key].v:start
// A field of a card that is being saved, or whose clash is not settled. What is saved is about to
// change, so words equal to it are still words to keep.
const clashOf=key=>key.replace(/^edit:/,'clash:')
const unsettled=(key,p=P)=>key.startsWith('edit:')&&(p.acting.has(key)||!!p.drafts[clashOf(key)])
// base is what was saved when the writing began. It decides later whether somebody else changed it.
function write(key,v,start='',p=P){
  const d=p.drafts[key]
  if(!unsettled(key,p)&&JSON.stringify(v)===JSON.stringify(d?d.base:start))delete p.drafts[key]
  else p.drafts[key]={v,base:d?d.base:start,at:Date.now()}
  p.touched.add(key);keep(p)
}
function forget(keys,p=P){for(const k of [].concat(keys)){delete p.drafts[k];delete p.err[k];p.touched.add(k)}keep(p)}
const input=(key,label,{start='',area,onenter,onescape,...rest}={})=>h(area?'textarea':'input',{key:'f:'+key,'aria-label':label,value:written(key,start),...(area?{}:{type:'text'}),
  oninput:e=>{const had=!!P.drafts[key];write(key,e.currentTarget.value,start);if(had!==!!P.drafts[key]||unsettled(key))draw()},
  // Enter that ends a Korean syllable is not an answer.
  onkeydown:e=>{
    if(e.isComposing||e.keyCode===229)return
    if(e.key==='Enter'&&onenter&&(!area||e.ctrlKey||e.metaKey)){e.preventDefault();onenter()}
    else if(e.key==='Escape'&&onescape){e.stopPropagation();onescape()}
  },...rest})

function say(text,{kind='info',link,p=P}={}){
  if(!p)return
  clearTimeout(p.quiet)
  p.notice={text,kind,link}
  if(kind==='info')p.quiet=setTimeout(()=>{p.notice=null;if(p===P)draw()},5000)
  if(p===P)draw()
}
const linkOf=err=>{
  const d=err.details||{}
  return d.approval?{view:'asks',approval:d.approval}:d.question?{view:'asks',question:d.question}:typeof d.item==='number'?{view:'card',item:d.item}:d.items?.length?{view:'card',item:d.items[0]}:d.key?{view:'settings',key:d.key}:undefined
}
// Every change goes through here, and only from something the person pressed. What was written is
// let go only after it is saved. at names the field that shows why it was not, unless refused
// takes the answer to a better place.
async function act(name,given,{clear=[],at,done,id=at||name,run,refused}={}){
  const p=P
  if(p.acting.has(id))return
  p.acting.add(id);if(at)delete p.err[at]
  draw()
  try{
    const r=await (run?run(p):send(p,name,given))
    forget(clear,p)
    if(done)say(typeof done==='function'?done(r):done,{p})
    return r
  }catch(err){
    if(!(err instanceof Refused))console.error(err)
    const text=(err instanceof Refused?err.message:'처리하지 못했습니다.')+(err.details?.host?' 처리됐는지 확인한 뒤 다시 시도하세요.':'')
    if(refused&&refused(err,text,p))return
    if(at)p.err[at]=text
    else say(text,{kind:'error',link:linkOf(err),p})
  }finally{
    p.acting.delete(id)
    if(p===P){draw();sync()}
  }
}
const busy=id=>P.acting.has(id)
const problem=key=>P.err[key]?h('p.problem',{role:'alert'},P.err[key]):null

// Reading
const setting=key=>P.settings[key]?.value
async function load(force){
  const p=P
  if(!p)return
  if(p.busy&&!force){p.again=true;return}
  const seq=++p.seq,route=p.route
  p.busy=true;p.again=false
  try{
    const data=await pages[route.view].load(route,p)
    if(p!==P||seq!==p.seq)return
    p.data=data;p.fail=null
  }catch(err){
    if(p!==P||seq!==p.seq)return
    if(!(err instanceof Refused))console.error(err)
    p.fail=err instanceof Refused?err:new Refused({message:'화면을 만들지 못했습니다.'})
  }finally{if(seq===p.seq)p.busy=false}
  draw()
  if(p.again)load()
}
async function loadBoard(p=P){const over=await call('overview',{},p);p.over=over;return over}
async function loadSettings(p=P){const rows=await call('settings',{},p);p.settings=Object.fromEntries(rows.map(r=>[r.key,r]))}
// Changes nobody sees on the lists.
const silent=['record','attached','detached','relinked','template.saved','template.removed','run.nudged','run.attached','tag.renamed','late']
const loud=c=>c.all||c.kinds.some(k=>!silent.includes(k))
// Reads again only what this change can have altered on the page that is open.
function apply(change,p=P){
  const round=change?.kinds?.includes('schedule.round')
  if(!change||change.revision<=p.rev&&!change.all&&!round)return
  p.rev=round?Math.max(p.rev||0,change.revision):change.revision
  // The first records of a project change what every page shows.
  const c={items:[],kinds:[],...change,all:change.all||p.over?.project.fresh}
  if(!c.all&&!c.items.length&&!c.kinds.length)return
  if(c.all||c.kinds.includes('setting'))loadSettings(p).then(draw,()=>{})
  if(p.route.view!=='home'&&(c.all||c.kinds.some(k=>/^(question|approval|problem|setting|status|schedule(?!\.round))/.test(k))))loadBoard(p).then(draw,()=>{})
  if(c.all||!p.data||pages[p.route.view].touches(c,p.data,p.route))soon(p)
}
// Many changes at once are read once.
function soon(p){p.due??=setTimeout(()=>{p.due=undefined;if(p===P)document.hidden?p.missed=true:load()},120)}
async function sync(p=P){
  if(!p||p.rev===undefined)return
  try{apply(await call('changes',{after:p.rev},p),p)}
  catch(err){if(err!==STALE&&p===P)say(err.message,{kind:'error'})}
}

async function show(context){
  if(P&&context&&P.scope===context.scope){Object.assign(P,{name:context.name,root:context.root});return draw()}
  if(P)flush(P)
  P=null
  if(!context){started=true;return draw()}
  let p=projects.get(context.scope)
  if(!p){
    p={scope:context.scope,drafts:{},touched:new Set(),err:{},acting:new Set(),stack:[],route:{view:'home'},ui:{folds:{},list:{filter:{open:true}}},settings:{},seq:0}
    projects.set(p.scope,p)
    const kept=await vault.read(p.scope)
    p.drafts={...kept.drafts,...p.drafts};Object.assign(p.ui,kept.ui)
    p.ui.folds??={};p.ui.list??={filter:{open:true}}
  }
  // Another project was opened while this one was read.
  if(context.scope!==wanted)return
  Object.assign(p,{name:context.name,root:context.root,busy:false,rev:undefined})
  P=p;started=true
  if(aim?.scope===p.scope)take()
  draw()
  await open()
}
async function open(){
  const p=P
  try{
    const [over]=await Promise.all([loadBoard(p),loadSettings(p)])
    p.rev=over.revision;p.broken=''
    if(p.route.view==='home'){p.data=over;p.fail=null;return draw()}
  }catch(err){if(err!==STALE&&p===P){p.broken=err.message;draw()}return}
  await load(true)
}
let wanted,aim,turns=0
function turn(context){turns++;wanted=context?.scope;return show(context)}
async function start(){
  failed=''
  // The worker may tell of another project before this answer arrives. What it tells is newer.
  const at=turns
  try{const context=await ask('context');if(at===turns)await turn(context)}catch(err){failed=err.message;started=true;draw()}
}
function take(){
  const g=aim
  aim=undefined
  go(g.item?{view:'card',item:g.item}:{view:'asks',question:g.question,approval:g.approval})
}

// The part of the page the person is in. A task can stand in two of them.
const part=()=>document.activeElement?.closest?.('section.part')?.dataset.k

// Moving between pages
function go(route,{replace}={}){
  if(!replace)P.stack=[...P.stack,{route:P.route,top:scrollY,focus:document.activeElement?.dataset?.k}].slice(-30)
  Object.assign(P,{route,data:null,fail:null,sure:null,form:null,choose:null,menu:false})
  P.reach={top:0,focus:'title'}
  draw();if(P.rev!==undefined)load(true)
}
function back(){
  const last=P.stack.pop()
  Object.assign(P,{route:last?.route||{view:'home'},data:null,fail:null,sure:null,form:null})
  P.reach=last||{top:0,focus:'title'}
  draw();if(P.rev!==undefined)load(true)
}
const reload=()=>P?(delete P.notice,open()):start()

// A step that cannot be taken back asks once more, in the same place.
const sure=(key,label,question,run,rest={})=>P.sure===key?
  h('span.sure',{key:'sure:'+key,role:'group','aria-label':question},small(question),button(label,()=>{P.sure=null;run()},{kind:'danger',key:'yes:'+key}),button('그만두기',()=>{P.sure=null;draw()})):
  button(label,()=>{P.sure=key;P.reach={focus:'yes:'+key};draw()},{key:'ask:'+key,...rest})
// Parts that are rarely needed stay closed. Their contents are made only when opened.
function fold(key,title,content,{open=false,count}={}){
  const on=P.ui.folds[key]??open
  return h('section.fold',{key:'fold:'+key},
    h('button.foldhead',{type:'button','aria-expanded':String(on),key:'foldhead:'+key,onclick:()=>{P.ui.folds[key]=!on;keep();draw()}},icon('down'),h('span',{},title),count!==undefined&&h('span.count',{},count)),
    on&&h('div.foldbody',{},content()))
}
function openUrl(url){
  if(!/^(https?|mailto):/i.test(url))return
  Promise.resolve(window.orca.shell?.openExternal(url)).then(r=>{if(r===undefined)say('이 환경에서는 링크를 열 수 없습니다: '+url)},()=>say('링크를 열지 못했습니다: '+url,{kind:'error'}))
}
function copy(text){navigator.clipboard.writeText(text).then(()=>say('복사했습니다.'),()=>say('복사하지 못했습니다.',{kind:'error'}))}
