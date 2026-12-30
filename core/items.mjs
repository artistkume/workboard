import {randomUUID} from 'node:crypto'
import {BoardError,refuse} from './error.mjs'
import {linkKinds,modes,statuses,statusNames} from './schema.mjs'
import {requirement,roleKey} from './settings.mjs'
import {blockers,closed,conditions,dropped,elsewhere,groupMoved,modeOf,needed,once,openTasks,unassigned} from './rules.mjs'
import {addTags,attach} from './files.mjs'
import {byHand,holds,mine,ownerOf} from './runs.mjs'
import {addRecord} from './records.mjs'

const clean=(v,max,name,{line=false,empty=true}={})=>{
  if(typeof v!=='string'||v.length>max||v.includes('\0'))refuse('bad_value',name+'은(는) '+max+'자 안의 글이어야 합니다.',{field:name})
  const t=line?v.replace(/\s+/g,' ').trim():v.replaceAll('\r\n','\n').trim()
  if(!t&&!empty)refuse('empty',name+'을(를) 적어 주세요.',{field:name})
  return t
}
export {clean}
// Accepts 12, "12", "#12" or the id. Numbers never repeat between tasks, groups and records.
export function find(b,ref,type){
  const n=typeof ref==='number'?ref:/^#?\d+$/.test(ref||'')?Number(String(ref).replace('#','')):undefined
  const r=n!==undefined?b.db.get('SELECT * FROM items WHERE number=?',n):typeof ref==='string'&&ref?b.db.get('SELECT * FROM items WHERE id=?',ref):undefined
  if(!r)refuse('not_found','작업을 찾지 못했습니다. 번호를 확인하세요.',{item:ref??null})
  if(type&&r.type!==type)refuse('wrong_type',type==='group'?'#'+r.number+'은(는) 과제가 아닙니다.':'#'+r.number+'은(는) 과제입니다. 작업 번호를 적으세요.',{item:r.number})
  return r
}
// What each field accepts. The same table serves registering, editing and bulk editing.
// A day without a clock time is that day here, not in Greenwich.
export const moment=(v,{end=false}={})=>{
  if(v===null)return null
  const t=typeof v==='number'?v:Date.parse(/^\d{4}-\d\d-\d\d$/.test(v)?v+(end?'T23:59:59':'T00:00'):v)
  if(!Number.isFinite(t))refuse('bad_value','시각을 2026-01-31T09:00 형식으로 적어 주세요.')
  return Math.round(t)
}
const pick=(set,name)=>v=>v===null||set.includes(v)?v:refuse('bad_value',name+'은(는) '+set.join(', ')+' 중에서 고르세요.')
export const fields={
  title:v=>clean(v,200,'제목',{line:true,empty:false}),
  body:v=>clean(v,60000,'내용'),
  criteria:v=>clean(v,20000,'완료 기준'),
  priority:v=>Number.isInteger(v)&&v>=-2&&v<=2?v:refuse('bad_value','우선순위는 -2부터 2까지입니다. 큰 수가 먼저입니다.'),
  category:v=>v===null?null:clean(v,40,'분류',{line:true})||null,
  group:(v,b)=>v===null?null:find(b,v,'group').id,
  role:v=>v===null?null:roleKey.test(v)?v:refuse('bad_value','역할 이름을 확인하세요.'),
  mode:pick(modes,'실행 방식'),
  effort:v=>v===null?null:/^[a-z]{1,20}$/i.test(v)?v:refuse('bad_value','추론 강도를 확인하세요.'),
  escalate:v=>v===null||v==='user'||roleKey.test(v)?v:refuse('bad_value','전달 대상은 user 또는 역할 이름입니다.'),
  needs_screen:v=>[true,false,0,1].includes(v)?+v:refuse('bad_value','화면 사용 여부는 true 또는 false입니다.'),
  approvals:v=>Array.isArray(v)&&v.length<=20&&v.every(requirement)?JSON.stringify(v):refuse('bad_value','승인 조건은 [{"point":"start|action|complete","action":"이름"}] 형식입니다.'),
  completion:v=>['auto','explicit'].includes(v)?v:refuse('bad_value','과제 완료 방식은 auto 또는 explicit입니다.'),
  due_at:v=>moment(v,{end:true}),
  ack:v=>[true,false,0,1].includes(v)?+v:refuse('bad_value','확인 표시는 true 또는 false입니다.'),
  extra:v=>v&&typeof v==='object'&&!Array.isArray(v)?JSON.stringify(v):refuse('bad_value','추가 속성은 JSON 객체입니다.')
}
const column={group:'group_id'},onlyTask=['group','role','mode','effort','escalate','needs_screen'],onlyGroup=['completion']
const readable=(b,name,v)=>name==='group'?v?b.db.value('SELECT number FROM items WHERE id=?',v):null:name==='approvals'||name==='extra'?JSON.parse(v):['needs_screen','ack'].includes(name)?!!v:v
const suits=(type,name)=>{
  if(!Object.hasOwn(fields,name))refuse('bad_field','바꿀 수 없는 항목입니다: '+name,{field:name,allowed:Object.keys(fields)})
  if((type==='group'?onlyTask:onlyGroup).includes(name))refuse('bad_field',(type==='group'?'과제':'작업')+'에는 없는 항목입니다: '+name,{field:name})
}

const sourceName=v=>clean(v,80,'출처',{line:true,empty:false}),sourceKey=v=>clean(v,300,'출처 식별자',{line:true,empty:false})
export const templateData=(b,ref)=>ref?JSON.parse(b.db.value('SELECT data FROM templates WHERE name=? OR id=?',ref,ref)??refuse('not_found','업무 템플릿을 찾지 못했습니다.',{template:ref})):{}
export function add(b,{title,type='task',template,needs=[],related=[],follows=[],tags=[],files=[],source,source_key,key,...rest}){
  if(!['task','group'].includes(type))refuse('bad_value','type은 task 또는 group입니다.')
  if(key){
    const old=b.db.get("SELECT i.number FROM events e JOIN items i ON i.id=e.item_id WHERE e.key=?",'add:'+key)
    if(old)return {status:'already',number:old.number}
  }
  if(source!==undefined||source_key!==undefined){
    source=sourceName(source);source_key=sourceKey(source_key)
    const old=b.db.value('SELECT number FROM items WHERE source=? AND source_key=?',source,source_key)
    if(old)return {status:'already',number:old}
  }
  const base=templateData(b,template)
  // What a template asks approval for is kept. The card may only add to it.
  fields.approvals(rest.approvals??[])
  const approvals=once([...(base.approvals||[]),...(rest.approvals||[])])
  const input={...base,...rest,title:title??base.title,...(approvals.length?{approvals}:{})}
  const row={id:randomUUID(),number:0,type,created_by:b.actor.name,created_at:b.now,updated_at:b.now}
  if(type==='group')row.completion='explicit'
  for(const [k,v] of Object.entries(input)){
    if(['needs','related','follows','tags','files'].includes(k)||v===undefined)continue
    suits(type,k)
    row[column[k]||k]=fields[k](v,b)
  }
  if(!row.title)refuse('empty','제목을 적어 주세요.',{field:'title'})
  if(source!==undefined)Object.assign(row,{source,source_key})
  row.number=b.db.number()
  b.db.insert('items',row)
  b.event('created',row.id,row.title,{type},key&&'add:'+key)
  for(const [kind,refs] of Object.entries({needs:[...(base.needs||[]),...(needs||[])],related:related||[],follows:follows||[]}))for(const ref of refs)link(b,{item:row.id,to:ref,kind})
  addTags(b,row.id,[...(base.tags||[]),...(tags||[])])
  for(const f of files||[])attach(b,{...f,item:row.id})
  // A finished group stays as it was judged. New work goes to a new one.
  if(row.group_id&&closed(find(b,row.group_id)))refuse('group_closed','이미 끝난 과제입니다. 후속 과제를 만들거나 독립 작업으로 등록하세요.')
  return {status:'added',number:row.number,id:row.id}
}

// Only changed fields are written. With the value the editor started from (base), a field that
// somebody else changed meanwhile is kept and both values are returned.
export function edit(b,{item,set,base,tags}){
  const r=find(b,item)
  if(!set&&!tags||set&&(typeof set!=='object'||Array.isArray(set)))refuse('bad_value','바꿀 항목을 set에 적어 주세요.')
  const own=ownerOf(b,r.id),user=b.actor.kind==='user',worker=!user&&holds(own,b.actor)&&r.created_by!==b.actor.name
  const change={},before={},after={},conflicts={}
  for(const [k,v] of Object.entries(set||{})){
    suits(r.type,k)
    const col=column[k]||k,next=fields[k](v,b)
    if(r[col]===next)continue
    if(base&&Object.hasOwn(base,k)){
      const from=base[k]===undefined?null:fields[k](base[k],b)
      if(from===next)continue
      if(from!==r[col]){conflicts[k]={base:base[k],current:readable(b,k,r[col]),mine:v};continue}
    }
    if(worker&&['criteria','effort','approvals','role','mode','escalate','ack'].includes(k))refuse('not_allowed','담당은 자기 작업의 완료 기준, 승인과 실행 설정을 바꿀 수 없습니다. 등록한 쪽에 요청하세요.',{field:k})
    if(k==='effort'&&!user&&r.created_by!==b.actor.name)refuse('not_allowed','추론 강도는 사용자와 이 작업을 등록한 AI만 바꿀 수 있습니다.',{field:k})
    if(k==='group')for(const g of [r.group_id,next])if(g&&closed(b.db.get('SELECT status FROM items WHERE id=?',g)))refuse('group_closed','이미 끝난 과제의 소속 작업은 바꾸지 않습니다.')
    change[col]=next;before[k]=readable(b,k,r[col]);after[k]=readable(b,k,next)
  }
  if(closed(r)&&Object.keys(change).some(k=>!['priority','ack','category','extra','group_id'].includes(k)))refuse('closed','끝난 작업의 내용은 바꾸지 않습니다. 후속 작업을 등록하세요.')
  // Leaving a group, or becoming a card for display, drops conditions as surely as deleting them.
  if(!user&&['approvals','group_id','mode'].some(k=>k in change)&&dropped(conditions(b,r),conditions(b,{...r,...change})).length)
    refuse('not_allowed','승인 조건은 사용자만 줄일 수 있습니다.',{field:Object.keys(after).find(k=>['approvals','group','mode'].includes(k))})
  if(tags)addTags(b,r.id,tags,true)
  if(Object.keys(change).length){
    if(change.ack===1&&r.acked_at)change.acked_at=null
    b.db.update('items',r.id,{...change,updated_at:b.now,version:r.version+1})
    if('mode' in change)leaveRequests(b,r.id)
    if(change.group_id&&waitsFor(b,r.id,needsOf(b,r.id)))refuse('circle','옮기면 서로를 기다리게 되는 과제입니다.',{item:r.number})
    b.event('edited',r.id,Object.keys(after).join(', '),{before,after,...(own&&['title','body','criteria'].some(k=>k in after)?{scope:true}:{})})
    if('group_id' in change)for(const g of [r.group_id,change.group_id])if(g)groupMoved(b,g)
  }
  return {status:Object.keys(conflicts).length?'conflict':'saved',number:r.number,version:b.db.value('SELECT version FROM items WHERE id=?',r.id),saved:Object.keys(after),...(Object.keys(conflicts).length?{conflicts}:{})}
}
export function editMany(b,{items,set,action,reason}){
  if(!Array.isArray(items)||!items.length||items.length>500)refuse('bad_value','대상은 1개부터 500개까지 고르세요.')
  if(!set&&!['hold','resume'].includes(action))refuse('bad_value','set 또는 action(hold, resume)을 적어 주세요.')
  const result=[]
  for(const item of items){
    // One that cannot change does not stop the others, and each says why.
    try{
      const now=b.db.part(()=>{
        const saved=set&&edit(b,{item,set})
        return action==='hold'?hold(b,{item,reason:reason||'일괄 보류'}):action==='resume'?resume(b,{item}):saved
      })
      result.push({item,status:'saved',now:now.status,...(now.blockers?{blockers:now.blockers}:{})})
    }catch(err){
      if(!(err instanceof BoardError)||err.code==='busy')throw err
      result.push({item,status:'refused',code:err.code,message:err.message})
    }
  }
  return {saved:result.filter(x=>x.status==='saved').length,result}
}

// Whether finishing any of these has to wait for this task or group. A task waits for its own
// prerequisites and its group's. A group also waits for its tasks.
const waitsFor=(b,id,from)=>!!b.db.value(`WITH RECURSIVE w(id) AS (SELECT value FROM json_each(?)
  UNION SELECT l.to_id FROM w JOIN items i ON i.id=w.id JOIN links l ON l.kind='needs' AND l.from_id IN (i.id,i.group_id)
  UNION SELECT t.id FROM w JOIN items t ON t.group_id=w.id)
  SELECT 1 FROM w JOIN items i ON i.id=w.id WHERE i.id=? OR i.group_id=? LIMIT 1`,JSON.stringify(from),id,id)
const needsOf=(b,id)=>b.db.all("SELECT l.to_id id FROM items i JOIN links l ON l.kind='needs' AND l.from_id IN (i.id,i.group_id) WHERE i.id=?",id).map(x=>x.id)
export function link(b,{item,to,kind='related',remove=false}){
  if(!Object.hasOwn(linkKinds,kind))refuse('bad_value','관계는 needs 선행, related 관련, follows 후속 중에서 고르세요.')
  const a=find(b,item),z=find(b,to)
  if(a.id===z.id)refuse('bad_value','자기 자신과는 연결할 수 없습니다.')
  if(remove){
    if(b.db.run('DELETE FROM links WHERE from_id=? AND to_id=? AND kind=?',a.id,z.id,kind).changes)b.event('unlinked',a.id,'#'+z.number,{kind})
    return {status:'saved'}
  }
  if(kind==='needs'){
    if(a.group_id===z.id)refuse('circle','소속 과제를 선행으로 둘 수 없습니다.')
    if(waitsFor(b,a.id,[z.id]))refuse('circle','서로를 기다리게 되는 선행 관계입니다.',{item:a.number,to:z.number})
  }
  if(b.db.run('INSERT OR IGNORE INTO links VALUES(?,?,?)',a.id,z.id,kind).changes)b.event('linked',a.id,'#'+z.number,{kind})
  return {status:'saved'}
}

// Who may move a task. A chat that no longer holds it cannot change what happens now; what it
// brings is kept as a late result.
function standing(b,r){
  const own=ownerOf(b,r.id),a=b.actor
  if(['user','automation'].includes(a.kind))return own?{own}:{}
  if(mine(b,own))return {own}
  const before=a.id&&b.db.get("SELECT id,model FROM runs WHERE item_id=? AND ended_at IS NOT NULL AND (session=? OR executor=? OR json_extract(detail,'$.by')=?) ORDER BY ended_at DESC LIMIT 1",r.id,a.kind==='ai'?a.id:null,a.name,a.name)
  if(before)return {late:before,own}
  if(own)refuse('not_owner','다른 담당이 맡고 있는 작업입니다.',{item:r.number,owner:own.session||own.executor})
  return {}
}
export function lateResult(b,r,late,text,files){
  const key='late:'+late.id+':'+b.hash(text)
  if(b.db.get('SELECT 1 x FROM events WHERE key=?',key))return {status:'already',number:r.number}
  const rec=addRecord(b,{type:'result',item:r.id,run:late.id,title:'이전 담당의 뒤늦은 결과',body:text,extra:{late:true}})
  for(const f of files||[])attach(b,{...f,record:rec.id,item:r.id,purpose:'result'})
  b.event('late',r.id,text.slice(0,300),{record:rec.number},key,late.id)
  return {status:'late',number:r.number,message:'이 작업은 더 이상 이 세션이 맡고 있지 않습니다. 결과는 이력에 보존했고 현재 상태는 바꾸지 않았습니다.'}
}
export function move(b,r,status,text,row={},data={}){
  b.db.update('items',r.id,{hold_reason:null,resume_on:null,resume_at:null,request:null,requested_at:null,...row,status,updated_at:b.now,version:b.db.value('SELECT version FROM items WHERE id=?',r.id)+1})
  b.event('status',r.id,text||'',{from:r.status,to:status,...data})
  if(r.group_id)groupMoved(b,r.group_id)
  else if(r.type==='group')groupMoved(b,r.id)
}
function release(b,own,outcome){
  if(!own||!outcome&&own.status==='waiting')return
  if(outcome)b.db.update('runs',own.id,{status:'ended',ended_at:b.now,outcome,slot:null})
  else b.db.update('runs',own.id,{status:'waiting',slot:null})
  b.event(outcome?'run.ended':'run.waiting',own.item_id,'',{outcome:outcome||null},undefined,own.id)
}

export function hold(b,{item,reason,until,resume_at,needs=[],progress}){
  const r=find(b,item),{own,late}=standing(b,r)
  if(late)return lateResult(b,r,late,'보류 요청: '+(reason||''))
  if(closed(r))refuse('closed','이미 끝난 작업입니다.')
  const on=until||(resume_at!=null?'time':needs.length?'ready':'manual')
  if(!['manual','ready','time','event'].includes(on))refuse('bad_value','재개 조건은 manual, ready, time, event 중에서 고르세요.')
  if(on==='time'&&resume_at==null)refuse('bad_value','다시 시작할 시각을 resume_at에 적어 주세요.')
  for(const n of needs)link(b,{item:r.id,to:n,kind:'needs'})
  if(progress)addRecord(b,{type:'handover',item:r.id,run:own?.id,body:progress})
  const why=clean(reason||'',2000,'보류 사유')
  move(b,r,'held',why,{hold_reason:why,resume_on:on,resume_at:on==='time'?moment(resume_at):null},{on})
  release(b,own)
  return {status:'held',number:r.number,resume:on}
}
// What still stops a worker of the board once the person has let the task go on: what the task waits
// for as one that is ready, and how it is set.
function stopsWorker(b,r,own){
  const none=unassigned(b,r,{own})
  return [...blockers(b,{...r,resume_on:'ready',resume_at:null}),...(none?[none]:[])]
}
export function resume(b,{item}){
  const r=find(b,item),{own,late}=standing(b,r)
  if(late)refuse('not_owner','현재 담당이 아닙니다.')
  if(r.status!=='held')refuse('wrong_status','보류 중인 작업이 아닙니다.',{status:r.status})
  if(r.type==='group'){
    move(b,r,r.started_at?'active':'waiting','재개')
    return {status:'resumed',number:r.number}
  }
  // The person or the chat that holds it goes straight on. A chat the board opened is woken by
  // the module that opened it, as soon as a place is free.
  if(own&&!own.session&&!byHand(own)&&elsewhere(b,r))refuse('other_mode','다른 프로그램이 실행하는 작업이라 새 담당을 열지 않습니다. 실행 방식을 바꾸거나 담당을 해제하세요.',{field:'mode'})
  if(own)needed(b,r,'start')
  const woken=own&&!holds(own,b.actor)&&!byHand(own)
  if(woken){
    b.db.update('items',r.id,{resume_on:'ready',resume_at:null,updated_at:b.now})
    b.event('resume.asked',r.id,'')
  }
  const stop=woken?stopsWorker(b,r,own):own?blockers(b,r).filter(x=>x.kind!=='held'):[]
  if(stop.length)return {status:'waiting',number:r.number,blockers:stop}
  if(woken)return {status:'queued',number:r.number,message:'재개를 요청했습니다. 실행할 수 있게 되면 담당이 이어서 합니다.'}
  move(b,r,own?'active':'waiting','재개')
  if(own){
    b.db.update('runs',own.id,{status:'running'})
    b.event('run.resumed',r.id,'',{},undefined,own.id)
  }
  return {status:own?'active':'waiting',number:r.number}
}
export function complete(b,{item,summary,files=[],key}){
  const r=find(b,item),text=clean(summary||'',20000,'완료 요약')
  const {own,late}=standing(b,r)
  if(r.status==='done'&&(late||!own)&&(!late||r.summary===text))return {status:'already',number:r.number}
  if(late)return lateResult(b,r,late,text||'완료 요청',files)
  if(closed(r))refuse('closed',statusNames[r.status]+'된 작업입니다.',{status:r.status})
  if(r.type==='group'){
    const open=openTasks(b,r.id)
    if(open.length)refuse('open_tasks','아직 끝나지 않은 소속 작업이 있습니다.',{items:open})
  }
  // Work that was never taken did not pass its approval to start either.
  const first=r.type==='task'&&!r.started_at&&b.actor.kind!=='user'?needed(b,r,'start'):[]
  if(first.length)return {status:'approval',number:r.number,approvals:first,message:'착수 승인을 먼저 받아야 합니다.'}
  for(const f of files)attach(b,{...f,item:r.id,purpose:'result'})
  const wait=needed(b,r,'complete',text)
  if(wait.length){
    b.db.update('items',r.id,{summary:text,updated_at:b.now})
    // A group stays open meanwhile, so that what is found missing can still be added and done.
    if(r.type==='task'&&r.status!=='held')move(b,{...r},'held','완료 승인을 기다림',{hold_reason:'완료 승인을 기다림',resume_on:'event'},{on:'event'})
    release(b,own)
    return {status:'approval',number:r.number,approvals:wait,message:'완료 승인을 요청했습니다. 승인되면 완료로 바뀝니다.'}
  }
  finish(b,r,text,own)
  return {status:'done',number:r.number}
}
export function finish(b,r,text,own=ownerOf(b,r.id)){
  drop(b,r,"point<>'action' AND status IN ('pending','held')")
  move(b,r,'done',text,{summary:text,finished_at:b.now,started_at:r.started_at||b.now})
  release(b,own,'done')
}
const drop=(b,r,which)=>b.db.run(`UPDATE approvals SET status='replaced' WHERE item_id=? AND ${which}`,r.id)
export function cancel(b,{item,reason}){
  const r=find(b,item),{own,late}=standing(b,r)
  if(late)refuse('not_owner','현재 담당이 아닙니다.')
  if(closed(r))return {status:'already',number:r.number}
  if(r.type==='group'&&openTasks(b,r.id).length)refuse('open_tasks','소속 작업을 먼저 끝내거나 취소하세요.')
  const why=clean(reason||'',2000,'취소 사유')
  move(b,r,'canceled',why,{summary:why,finished_at:b.now})
  release(b,own,'canceled')
  b.db.run("UPDATE questions SET status='withdrawn' WHERE item_id=? AND status='open'",r.id)
  drop(b,r,"status IN ('pending','held')")
  return {status:'canceled',number:r.number}
}
// A mistake of the person can be taken back. What a group was judged on stays.
export function reopen(b,{item,reason}){
  const r=find(b,item)
  if(b.actor.kind!=='user')refuse('not_allowed','끝난 작업은 사용자만 다시 열 수 있습니다. 후속 작업을 등록하세요.')
  if(!closed(r))refuse('wrong_status','끝난 작업이 아닙니다.')
  if(r.type==='group'||r.group_id&&closed(find(b,r.group_id)))refuse('group_closed','끝난 과제는 다시 열지 않습니다. 후속 작업을 연결하세요.')
  // It starts over, and what was approved for the first time does not count for the second.
  drop(b,r,"point<>'action' AND status IN ('approved','rejected')")
  move(b,r,'waiting',clean(reason||'다시 열기',2000,'사유'),{finished_at:null,acked_at:null})
  return {status:'waiting',number:r.number}
}
// The person has seen the result. It approves nothing and holds nothing.
export function acknowledge(b,{item}){
  const r=find(b,item)
  if(b.actor.kind!=='user')refuse('not_allowed','결과 확인은 사용자가 표시합니다.')
  if(r.status!=='done')refuse('wrong_status','완료된 작업이 아닙니다.')
  if(!r.acked_at){b.db.update('items',r.id,{acked_at:b.now});b.event('acked',r.id,'')}
  return {status:'saved',number:r.number}
}
// The one place that writes a request to run. A task left to others takes none.
export function request(b,id,kind,at=b.now){
  if(!elsewhere(b,find(b,id)))b.db.update('items',id,{request:kind,requested_at:at})
}
function unask(b,r){
  b.db.update('items',r.id,{request:null,requested_at:null})
  b.event('run.unasked',r.id,'')
}
// After the way of running changed for one task or for the project: what was asked for ends where
// the task is now left to others.
export function leaveRequests(b,id){
  for(const r of id?[find(b,id)]:b.db.all('SELECT * FROM items WHERE request IS NOT NULL'))if(r.request&&elsewhere(b,r))unask(b,r)
}
// Asks for this one task to start, without touching its priority or anybody else's work.
export function runNow(b,{item,full,cancel:stop}){
  const r=find(b,item,'task')
  if(stop){
    unask(b,r)
    return {status:'canceled',number:r.number}
  }
  if(b.actor.kind!=='user')refuse('not_allowed','지금 실행은 사용자가 요청합니다.')
  if(!['waiting','held'].includes(r.status))refuse('wrong_status','시작 전이거나 보류한 작업만 실행할 수 있습니다.',{status:r.status})
  if(elsewhere(b,r))refuse('other_mode','다른 프로그램이 실행하는 작업입니다. 실행 방식을 먼저 바꾸세요.',{field:'mode'})
  if(byHand(ownerOf(b,r.id)))refuse('owned','이미 맡은 담당이 있어 새로 실행할 수 없습니다. 맡은 담당이 이어서 하려면 재개하고, 이어갈 수 없으면 작업을 열어 담당을 해제한 뒤 다시 실행하세요.')
  if(!r.role)refuse('no_role','실행할 역할을 먼저 정하세요.',{field:'role'})
  if(full!==undefined&&!['next','extra'].includes(full))refuse('bad_value','full은 next 또는 extra입니다.')
  needed(b,r,'start')
  const stops=blockers(b,{...r,resume_on:'ready',resume_at:null})
  if(stops.length)return {status:'blocked',number:r.number,blockers:stops}
  request(b,r.id,full||b.settings.get('whenFull'))
  if(r.status==='held')b.db.update('items',r.id,{resume_on:'ready',resume_at:null})
  b.event('run.asked',r.id,'',{full:full||null})
  return {status:'requested',number:r.number}
}
// Hands an unsolved problem to the one place set for it. The task waits for the answer.
export function escalate(b,{item,problem,tried,to}){
  const r=find(b,item,'task'),{late}=standing(b,r)
  if(late)refuse('not_owner','현재 담당이 아닙니다.')
  const text=clean(problem||'',8000,'남은 문제',{empty:false}),did=clean(tried||'',8000,'시도한 방법')
  const target=fields.escalate(to??null)||r.escalate||b.settings.get('escalate'),body=text+(did?'\n\n시도한 방법\n'+did:'')
  addRecord(b,{type:'cause',item:r.id,title:'해결하지 못한 문제',body})
  if(target==='user'){
    const q=b.ask({item:r.id,title:'#'+r.number+' '+r.title.slice(0,120),body,required:true,key:'escalate:'+r.id})
    hold(b,{item:r.id,reason:'사용자의 판단을 기다림',until:'ready'})
    return {status:'asked',number:r.number,question:q.number}
  }
  const made=add(b,{title:'문제 해결: '+r.title.slice(0,150),body:'#'+r.number+' 담당이 해결하지 못했습니다.\n\n'+body,criteria:'원인을 해결하거나 판단에 필요한 답을 #'+r.number+'의 이력에 남긴다.',role:target,mode:'auto',priority:Math.min(2,r.priority+1),...(r.group_id?{group:r.group_id}:{}),related:[r.id],key:'escalate:'+r.id+':'+b.hash(body)})
  hold(b,{item:r.id,reason:'#'+made.number+'에서 해결 중',needs:[made.number]})
  return {status:'handed',number:r.number,task:made.number}
}
// A status another program owns. For a card that only shows it, it is copied as it is. Where the
// other program does the work, approvals still count, and the task moves as with any worker.
export function sync(b,{source,key,title,status,summary='',url,...rest}){
  if(!statuses.includes(status))refuse('bad_value','status는 '+statuses.join(', ')+' 중에서 고르세요.')
  const from=sourceName(source),name=sourceKey(key),text=clean(summary,20000,'설명')
  const at=()=>b.db.get('SELECT * FROM items WHERE source=? AND source_key=?',from,name)
  if(!at())add(b,{title,source:from,source_key:name,mode:rest.mode||'board',...rest,...(url?{files:[{location:url,kind:'link',title:'원본'}]}:{})})
  const r=at(),set={...rest,...(title?{title}:{})},change=()=>{if(Object.keys(set).length&&!closed(at()))edit(b,{item:r.id,set})}
  change()
  const now=at(),mirror=modeOf(b,now)==='board',own=ownerOf(b,r.id),done={status:'saved',number:r.number}
  if(own&&!mirror&&own.origin!=='external'&&modeOf(b,now)!=='external')refuse('not_owner','작업판의 담당이 맡고 있는 작업입니다.')
  if(now.status===status){
    const col=closed(now)?'summary':status==='held'?'hold_reason':undefined
    if(col&&text&&text!==now[col]){b.db.update('items',r.id,{[col]:text,updated_at:b.now});b.event('synced',r.id,text)}
    return done
  }
  if(closed(now)&&(now.type==='group'||!mirror))refuse('closed','끝난 작업입니다. 후속 작업을 등록하세요.',{status:now.status})
  if(!mirror){
    const late=standing(b,now).late
    if(late)return lateResult(b,now,late,statusNames[status]+(text?': '+text:''))
    if(status==='active'){
      const wait=needed(b,now,'start')
      if(wait.length)return {status:'approval',number:r.number,approvals:wait}
    }else if(status!=='waiting'){
      const got=status==='done'?complete(b,{item:r.id,summary:text}):status==='canceled'?cancel(b,{item:r.id,reason:text}):hold(b,{item:r.id,reason:text,until:'event'})
      return got.status===status?done:got
    }
  }
  const end=closed({status})
  move(b,now,status,text,{started_at:now.started_at||(status==='waiting'?null:b.now),finished_at:end?b.now:null,summary:end?text:now.summary,...(status==='held'?{hold_reason:text,resume_on:'event'}:{})})
  if(own&&status==='active')b.db.update('runs',own.id,{status:'running'})
  else release(b,own,end?status:status==='waiting'?'returned':undefined)
  if(closed(now))change()
  return done
}
