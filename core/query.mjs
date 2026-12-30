import {refuse} from './error.mjs'
import {find,moment} from './items.mjs'
import {blockers,busyGroups,closed,modeOf,requirements,unassigned} from './rules.mjs'
import {page} from './records.mjs'
import {modes} from './schema.mjs'
import {shown} from './files.mjs'

const ago=(v,end)=>v===undefined||v===null||v===''?undefined:/^\d+d$/.test(v)?Date.now()-parseInt(v)*86400000:moment(v,{end})
const many=v=>v===undefined?undefined:Array.isArray(v)?v:[v]
const columns=`i.id,i.number,i.type,i.title,i.status,i.priority,i.category,i.role,i.mode,i.hold_reason,i.resume_on,i.resume_at,i.request,i.due_at,i.created_at,i.updated_at,i.started_at,i.finished_at,i.version,i.ack,i.acked_at,i.completion,i.source,
  g.number group_number,g.title group_title,r.id run,r.status run_status,r.session,r.model,r.executor,r.origin,r.started_at run_at`
const from=`FROM items i LEFT JOIN items g ON g.id=i.group_id LEFT JOIN runs r ON r.item_id=i.id AND r.ended_at IS NULL`
function where(b,f={}){
  const w=['1'],a=[],put=(q,...v)=>{w.push(q);a.push(...v)},set=(col,v)=>put(`${col} IN (${v.map(()=>'?').join(',')})`,...v)
  if(f.type)set('i.type',many(f.type))
  if(f.status)set('i.status',many(f.status))
  if(f.open)put("i.status NOT IN ('done','canceled')")
  if(f.category!==undefined)f.category===null?put('i.category IS NULL'):set('i.category',many(f.category))
  if(f.role!==undefined)f.role===null?put('i.role IS NULL'):set('i.role',many(f.role))
  if(f.priority!==undefined)set('i.priority',many(f.priority))
  if(f.group!==undefined)f.group===null?put('i.group_id IS NULL'):put('i.group_id=?',find(b,f.group,'group').id)
  if(f.tag)for(const t of many(f.tag))put('EXISTS(SELECT 1 FROM item_tags x JOIN tags t ON t.id=x.tag_id WHERE x.item_id=i.id AND t.name=?)',t)
  const m=[f.mode??[]].flat().filter(Boolean)
  if(m.length)put(`coalesce(i.mode,g.mode,?) IN (${m.map(()=>'?').join(',')})`,b.settings.get('mode'),...m)
  if(f.owner)put('EXISTS(SELECT 1 FROM runs o WHERE o.item_id=i.id AND (o.session=? OR o.executor=? OR o.model=?))',f.owner,f.owner,f.owner)
  const day={created:'i.created_at',updated:'i.updated_at',finished:'i.finished_at'}[f.by||'updated']
  if(!day)refuse('bad_value','by는 created, updated, finished 중 하나입니다.')
  if(ago(f.from)!==undefined)put(day+'>=?',ago(f.from))
  if(ago(f.to)!==undefined)put(day+'<=?',ago(f.to,true))
  if(f.unseen)put("i.ack=1 AND i.acked_at IS NULL AND i.status='done'")
  if(f.manualHold)put("i.status='held' AND i.resume_on='manual'")
  if(f.review)put(`(i.status='held' AND i.resume_on='manual' OR EXISTS(SELECT 1 FROM questions q WHERE q.item_id=i.id AND q.status='open') OR EXISTS(SELECT 1 FROM approvals p WHERE p.item_id=i.id AND p.status IN ('pending','held')))`)
  if(f.overdue)put("i.due_at<? AND i.status NOT IN ('done','canceled')",Date.now())
  if(f.text)put('(instr(lower(i.title),lower(?)) OR instr(lower(i.body),lower(?)) OR instr(lower(i.criteria),lower(?)) OR instr(lower(ifnull(i.summary,\'\')),lower(?)) OR CAST(i.number AS TEXT)=?)',f.text,f.text,f.text,f.text,String(f.text).replace('#',''))
  return {w:w.join(' AND '),a}
}
const orders={next:"i.priority DESC,i.number",recent:'i.updated_at DESC',finished:'i.finished_at DESC',created:'i.created_at DESC',number:'i.number'}
export const waitingFor=(b,x)=>x.status==='waiting'||x.status==='held'?blockers(b,b.db.get('SELECT * FROM items WHERE id=?',x.id)):[]
// What a row waits for, and why nobody is given it by itself. The second is told only where tasks are
// given out. A chat that holds a task is its worker already, and what is held by hand says why it is
// held. The settings are read once for all rows.
function reasonsOf(b){
  const automatic=b.settings.get('automatic'),executors=b.settings.get('executors')
  return x=>{
    if(!['waiting','held'].includes(x.status))return {}
    const r=b.db.get('SELECT * FROM items WHERE id=?',x.id),waits=blockers(b,r)
    const told=x.type==='task'&&(x.request||automatic)&&(!x.run||['auto','now'].includes(x.origin)),none=told&&unassigned(b,r,{own:x.run&&{session:x.session},executors})
    return {...(waits.length?{waits}:{}),...(none&&!(x.status==='held'&&none.kind==='mode')?{unassigned:none}:{})}
  }
}
// How many waiting tasks the queue would give out, once what they wait for is settled.
const assignable=(b,executors=b.settings.get('executors'))=>b.db.all("SELECT coalesce(i.mode,g.mode,?) mode,i.role,i.request IS NOT NULL request,count(*) n FROM items i LEFT JOIN items g ON g.id=i.group_id WHERE i.type='task' AND i.status='waiting' GROUP BY 1,2,3",b.settings.get('mode'))
  .reduce((n,x)=>unassigned(b,x,{executors})?n:n+x.n,0)
export function list(b,{limit=50,offset=0,sort,count=true,waits=true,...f}={}){
  const {w,a}=where(b,f),by=orders[sort||(f.status&&many(f.status).every(s=>['done','canceled'].includes(s))?'finished':'next')]
  if(!by||sort&&!Object.hasOwn(orders,sort))refuse('bad_value','sort는 '+Object.keys(orders).join(', ')+' 중 하나입니다.')
  const items=b.db.all(`SELECT ${columns} ${from} WHERE ${w} ORDER BY ${by} LIMIT ? OFFSET ?`,...a,page(limit),offset|0)
  const reasons=waits&&reasonsOf(b)
  for(const x of items){
    if(waits)Object.assign(x,reasons(x))
    if(x.type==='group')x.progress=progress(b,x.id)
  }
  return {items,...(count?{total:b.db.value(`SELECT count(*) ${from} WHERE ${w}`,...a)}:{})}
}
export function progress(b,id){
  const n=b.db.get("SELECT count(*) total,sum(status='done') done,sum(status='active') active,sum(status='held') held,sum(status='waiting') waiting,sum(status='canceled') canceled FROM items WHERE group_id=?",id)
  for(const k in n)n[k]??=0
  return {...n,finishable:n.done>0&&n.done+n.canceled===n.total}
}
const question=q=>({...q,choices:JSON.parse(q.choices),required:!!q.required,archived:!!q.archived})
const qs=`SELECT q.id,q.number,q.kind,q.title,q.body,q.choices,q.recommend,q.why,q.required,q.priority,q.archived,q.status,q.choice,q.answer,q.key,q.asked_by,q.asked_at,q.answered_by,q.answered_at,i.number item,i.title item_title FROM questions q LEFT JOIN items i ON i.id=q.item_id`
const as=`SELECT p.id,p.number,p.point,p.action,p.target,p.content,p.why,p.status,p.requested_by,p.requested_at,p.decided_by,p.decided_at,p.note,p.used_at,p.used_by,p.result,i.number item,i.title item_title FROM approvals p LEFT JOIN items i ON i.id=p.item_id`
// Long words are shortened wherever many are listed. One asked for by its number comes whole, and
// cut says that there is more, so that nobody decides on a part.
const short=(row,max,...keys)=>{
  for(const k of keys)if(row[k]?.length>max){row[k]=row[k].slice(0,max);row.cut=true}
  return row
}
const files=(b,col,id)=>b.db.all(`SELECT * FROM attachments WHERE ${col}=? AND removed_at IS NULL ORDER BY at`,id).map(a=>shown(b,a))
export const questions=(b,{number,status=number?'all':'open',item,archived=!!number,text,limit=100,offset=0,max=number?1e9:8000}={})=>b.db.all(`${qs} WHERE ${number?'q.number='+ +number:'1'} AND (?='all' OR q.status=?) ${item===undefined?'':'AND q.item_id=?'} AND (?=1 OR q.archived=0) AND (? IS NULL OR instr(lower(q.title||q.body||ifnull(q.answer,'')),lower(?)))
  ORDER BY q.status='open' DESC,q.kind='problem' DESC,q.required DESC,q.priority DESC,q.number LIMIT ? OFFSET ?`,status,status,...(item===undefined?[]:[find(b,item).id]),+archived,text??null,text??null,page(limit),offset|0).map(q=>short({...question(q),files:files(b,'question_id',q.id)},max,'body'))
export const approvals=(b,{number,status=number?'all':'open',item,limit=100,offset=0,max=number?1e9:8000}={})=>b.db.all(`${as} WHERE ${number?'p.number='+ +number:'1'} AND (?='all' OR ?='open' AND p.status IN ('pending','held') OR p.status=?) ${item===undefined?'':'AND p.item_id=?'} ORDER BY p.requested_at DESC LIMIT ? OFFSET ?`,status,status,status,...(item===undefined?[]:[find(b,item).id]),page(limit),offset|0)
  .map(a=>short({...a,files:files(b,'approval_id',a.id)},max,'content'))

export function show(b,{item,history=20}={}){
  const r=find(b,item),group=r.group_id&&b.db.get('SELECT number,title,status FROM items WHERE id=?',r.group_id)
  const {id,group_id,approvals:own,extra,...rest}=r
  const links=b.db.all(`SELECT l.kind,'out' way,i.number,i.title,i.status,i.type FROM links l JOIN items i ON i.id=l.to_id WHERE l.from_id=? UNION ALL SELECT l.kind,'in',i.number,i.title,i.status,i.type FROM links l JOIN items i ON i.id=l.from_id WHERE l.to_id=? ORDER BY 1,3`,id,id)
  return {...rest,id,group:group||null,extra:JSON.parse(extra),needs_screen:!!r.needs_screen,ack:!!r.ack,
    approvals:{own:JSON.parse(own),all:requirements(b,r)},mode_now:modeOf(b,r),waits:closed(r)?[]:blockers(b,r),
    ...(r.type==='group'?{progress:progress(b,id)}:{}),
    tags:b.db.all('SELECT t.name FROM item_tags x JOIN tags t ON t.id=x.tag_id WHERE x.item_id=? ORDER BY t.name',id).map(t=>t.name),links,
    runs:b.db.all('SELECT id,status,executor,session,model,effort,role,slot,folder,origin,reason,outcome,nudges,started_at,ended_at FROM runs WHERE item_id=? ORDER BY started_at DESC LIMIT 20',id),
    questions:questions(b,{item:id,status:'all',archived:true}),asked:approvals(b,{item:id,status:'all'}),
    files:b.db.all('SELECT * FROM attachments WHERE item_id=? AND removed_at IS NULL ORDER BY at',id).map(a=>shown(b,a)),
    times:times(b,r),history:events(b,{item:id,limit:history})}
}
export {modeOf}
export function events(b,{item,after,before,kind,limit=50,full=false}={}){
  const rows=b.db.all(`SELECT e.id,e.at,e.actor,e.kind,e.text,e.data,e.run_id run,i.number item FROM events e LEFT JOIN items i ON i.id=e.item_id WHERE e.id>? AND e.id<? ${item===undefined?'':'AND e.item_id=?'} ${kind==null?'':'AND e.kind=?'} ORDER BY e.id ${after===undefined?'DESC':''} LIMIT ?`,
    after??0,before??Number.MAX_SAFE_INTEGER,...(item===undefined?[]:[find(b,item).id]),...(kind==null?[]:[kind]),page(limit)).map(e=>({...e,data:JSON.parse(e.data)}))
  // A record is written once. The history points at it and shows its words.
  for(const e of rows){
    if(e.kind==='record')e.body=b.db.value('SELECT body FROM records WHERE number=?',e.data.number)
    if(!full)for(const x of [e,e.data.before,e.data.after])if(x&&typeof x==='object')for(const [k,v] of Object.entries(x))if(typeof v==='string'&&v.length>4000){x[k]=v.slice(0,4000);e.cut=true}
  }
  return rows
}
// What changed since a revision, small enough to send to every open panel.
export function changes(b,{after=0}={}){
  const rows=b.db.all('SELECT e.id,e.kind,i.number item,g.number grp FROM events e LEFT JOIN items i ON i.id=e.item_id LEFT JOIN items g ON g.id=i.group_id WHERE e.id>? ORDER BY e.id LIMIT 1001',after)
  // Nothing newer, or a number this file never reached: it was replaced. A restore touches everything.
  const now=rows.at(-1)?.id??b.db.revision()
  if(rows.length>1000||now<after||rows.some(r=>r.kind==='restored'))return {revision:b.db.revision(),all:true}
  return {revision:now,items:[...new Set(rows.flatMap(r=>[r.item,r.grp]).filter(Boolean))],kinds:[...new Set(rows.map(r=>r.kind))]}
}
export function search(b,{text,limit=30,offset=0,kinds}={}){
  if(typeof text!=='string'||!text.trim())refuse('empty','검색어를 적어 주세요.')
  const q=text.trim(),bare=q.replace(/^#/,''),has=c=>`instr(lower(${c}),lower(?1))`,on=k=>!kinds||kinds.includes(k)
  const cut=c=>`substr(${c},max(1,instr(lower(${c}),lower(?1))-40),160)`
  const parts=[
    on('item')&&`SELECT 'item' kind,i.number,i.number item,i.title,CASE WHEN ${has('i.body')} THEN ${cut('i.body')} WHEN ${has("ifnull(i.summary,'')")} THEN ${cut('i.summary')} ELSE '' END text,i.status,i.updated_at at,CASE WHEN CAST(i.number AS TEXT)=?2 THEN 0 WHEN ${has('i.title')} THEN 1 ELSE 2 END rank FROM items i WHERE CAST(i.number AS TEXT)=?2 OR ${has('i.title')} OR ${has('i.body')} OR ${has('i.criteria')} OR ${has("ifnull(i.summary,'')")} OR EXISTS(SELECT 1 FROM item_tags x JOIN tags t ON t.id=x.tag_id WHERE x.item_id=i.id AND ${has('t.name')})`,
    on('record')&&`SELECT 'record',r.number,i.number,CASE WHEN r.title='' THEN substr(r.body,1,80) ELSE r.title END,${cut('r.body')},r.type,r.at,CASE WHEN CAST(r.number AS TEXT)=?2 THEN 0 ELSE 3 END FROM records r LEFT JOIN items i ON i.id=r.item_id WHERE CAST(r.number AS TEXT)=?2 OR ${has('r.title')} OR ${has('r.body')}`,
    on('question')&&`SELECT 'question',q.number,i.number,q.title,CASE WHEN ${has("ifnull(q.answer,'')")} THEN ${cut('q.answer')} ELSE ${cut('q.body')} END,q.status,q.asked_at,3 FROM questions q LEFT JOIN items i ON i.id=q.item_id WHERE CAST(q.number AS TEXT)=?2 OR ${has('q.title')} OR ${has('q.body')} OR ${has("ifnull(q.answer,'')")}`,
    on('approval')&&`SELECT 'approval',p.number,i.number,p.action||' '||p.target,${cut('p.content')},p.status,p.requested_at,3 FROM approvals p LEFT JOIN items i ON i.id=p.item_id WHERE CAST(p.number AS TEXT)=?2 OR ${has('p.action')} OR ${has('p.target')} OR ${has('p.content')}`,
    on('file')&&`SELECT 'file',NULL,i.number,CASE WHEN a.title='' THEN a.location ELSE a.title END,a.location,a.kind,a.at,3 FROM attachments a LEFT JOIN items i ON i.id=a.item_id WHERE a.removed_at IS NULL AND (${has('a.title')} OR ${has('a.location')})`,
    on('event')&&`SELECT 'event',NULL,i.number,i.title,${cut('e.text')},e.kind,e.at,4 FROM events e JOIN items i ON i.id=e.item_id WHERE e.kind IN ('status','late') AND ${has('e.text')}`
  ].filter(Boolean)
  const hits=b.db.all(`SELECT * FROM (${parts.join(' UNION ALL ')}) ORDER BY rank,at DESC LIMIT ?3 OFFSET ?4`,q,bare,page(limit)+1,offset|0)
  return {hits:hits.slice(0,page(limit)),more:hits.length>page(limit)}
}
export function overview(b){
  const count=Object.fromEntries(b.db.all("SELECT status,count(*) n FROM items WHERE type='task' GROUP BY status").map(x=>[x.status,x.n]))
  const pick=(f,limit)=>list(b,{type:'task',limit,count:false,...f}).items
  const automatic=b.settings.get('automatic'),reasons=reasonsOf(b),sections=b.settings.get('sections')
  // Cards that only show another program's work leave the next tasks once they have a part of their own.
  const shown=sections.includes('shown')&&list(b,{type:'task',status:'waiting',mode:'board',limit:8})
  return {revision:b.db.revision(),project:{name:b.place.name,root:b.place.root},counts:count,
    attention:{questions:questions(b,{limit:20,max:500}),approvals:approvals(b,{limit:20,max:500}),held:pick({manualHold:true},10),unseen:pick({unseen:true},10),overdue:pick({overdue:true},10)},
    active:pick({status:'active'},50),next:pick({status:'waiting',...(shown?{mode:modes.filter(m=>m!=='board')}:{})},8),...(shown?{shown}:{}),held:b.db.all(`SELECT ${columns} ${from} WHERE i.type='task' AND i.status='held' AND i.resume_on<>'manual' ORDER BY i.updated_at DESC LIMIT 10`).map(x=>({...x,...reasons(x)})),
    groups:list(b,{type:'group',open:true,limit:20,count:false}).items,groupLimit:{busy:busyGroups(b),max:b.settings.get('maxGroups')},
    done:pick({status:['done'],waits:false},6),schedules:schedules(b,{limit:6}),
    sections,...(automatic?{assignable:assignable(b)}:{}),uses:{automatic,paused:b.settings.get('paused'),speed:b.settings.get('speed'),away:b.settings.get('away'),roles:b.settings.get('roles').map(x=>x.key),ai:Object.values(b.settings.get('executors')).some(x=>x.use==='ai')}}
}
// A round of a command that was passed over does not hide how the last one that ran went.
export const schedules=(b,{limit=100}={})=>b.db.all(`SELECT s.id,s.name,s.job,s.template,s.rule,s.missed,s.enabled,s.host,s.next_at,i.number item,
    (SELECT count(*) FROM occurrences o WHERE o.schedule_id=s.id AND o.status='ask') asks FROM schedules s LEFT JOIN items i ON i.id=s.item_id ORDER BY s.enabled DESC,s.next_at IS NULL,s.next_at LIMIT ?`,page(limit))
  .map(s=>({...s,enabled:!!s.enabled,template:JSON.parse(s.template),rule:JSON.parse(s.rule),last:b.db.get('SELECT o.due_at,o.status,o.note,o.at,o.ended_at,i.number item FROM occurrences o LEFT JOIN items i ON i.id=o.item_id WHERE o.schedule_id=? ORDER BY '+(s.job==='task'?'':"o.status IN ('ask','skipped'),o.at DESC,")+'o.due_at DESC LIMIT 1',s.id)||null,
    ...(s.asks?{asked:b.db.all("SELECT due_at FROM occurrences WHERE schedule_id=? AND status='ask' ORDER BY due_at LIMIT 50",s.id).map(o=>o.due_at)}:{})}))

// Times come from the recorded changes only. What was not recorded is not guessed.
export function times(b,r){
  const end=r.finished_at||Date.now(),held={}
  let at=null,why='',firstRun=null
  for(const e of b.db.all("SELECT at,kind,text,data FROM events WHERE item_id=? AND kind IN ('status','run.started') ORDER BY id",r.id)){
    if(e.kind==='run.started'){firstRun??=e.at;continue}
    const {to}=JSON.parse(e.data)
    if(at!==null){held[why]=(held[why]||0)+e.at-at;at=null}
    if(to==='held'){at=e.at;why=e.text||'사유 없음'}
  }
  if(at!==null)held[why]=(held[why]||0)+end-at
  // Overlapping runs are added up for the work done, not for the time that passed.
  const runs=b.db.all("SELECT executor,model,started_at,ended_at,id FROM runs WHERE item_id=? ORDER BY started_at",r.id).map(x=>({by:x.model||x.executor,ms:worked(b,x)}))
  return {created:r.created_at,started:r.started_at,finished:r.finished_at,elapsed:r.started_at?end-r.started_at:null,beforeRun:firstRun?firstRun-r.created_at:null,held,runs}
}
function worked(b,run){
  let from=run.started_at,sum=0
  for(const e of b.db.all("SELECT at,kind FROM events WHERE run_id=? AND kind IN ('run.waiting','run.resumed','run.ended') ORDER BY id",run.id)){
    if(e.kind==='run.resumed')from??=e.at
    else if(from!==null){sum+=e.at-from;from=null}
  }
  return sum+(from===null?0:(run.ended_at||Date.now())-from)
}
export function stats(b,{days=30,...f}={}){
  const since=Date.now()-Math.max(1,Math.min(3650,days))*86400000,{w,a}=where(b,{type:'task',...f})
  const n=b.db.get(`SELECT sum(i.created_at>=?) created,sum(i.status='done' AND i.finished_at>=?) done,sum(i.status='canceled' AND i.finished_at>=?) canceled,sum(i.status='held') held,
    avg(CASE WHEN i.status='done' AND i.finished_at>=? AND i.started_at IS NOT NULL THEN i.finished_at-i.started_at END) average ${from} WHERE ${w}`,since,since,since,since,...a)
  const roles={}
  let ai=0,script=0
  for(const r of b.db.all(`SELECT o.id,o.executor,o.model,o.role,o.outcome,o.started_at,o.ended_at,i.created_at,(SELECT min(started_at) FROM runs z WHERE z.item_id=i.id) first ${from.replace('FROM items i','FROM runs o JOIN items i ON i.id=o.item_id')} WHERE o.started_at>=? AND ${w}`,since,...a)){
    const ms=worked(b,r),x=roles[r.role||'-']??={role:r.role,runs:0,ms:0,failed:0,waited:0,first:0}
    if(r.model)ai+=ms;else if(r.executor==='script')script+=ms
    x.runs++;x.ms+=ms
    if(['failed','lost'].includes(r.outcome))x.failed++
    if(r.first===r.started_at){x.first++;x.waited+=r.started_at-r.created_at}
  }
  const stuck=b.db.all(`SELECT e.text reason,count(*) count,count(DISTINCT e.item_id) items FROM events e JOIN items i ON i.id=e.item_id LEFT JOIN items g ON g.id=i.group_id WHERE e.kind='status' AND json_extract(e.data,'$.to')='held' AND e.at>=? AND ${w} GROUP BY e.text ORDER BY count DESC LIMIT 20`,since,...a)
  return {since,...n,aiMs:ai,scriptMs:script,roles:Object.values(roles).map(({waited,first,...x})=>({...x,averageMs:x.runs?Math.round(x.ms/x.runs):null,averageWaitMs:first?Math.round(waited/first):null})),stuck}
}
