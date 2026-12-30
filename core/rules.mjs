// Why a task may not start or finish yet. Everything that asks, from the panel to the dispatcher,
// gets the answer here, and it is worked out from what is recorded, never stored.
export const closed=r=>['done','canceled'].includes(r.status)
export function requirements(b,r){
  const group=r.group_id&&b.db.get('SELECT approvals FROM items WHERE id=?',r.group_id)
  const all=[...b.settings.get('approvals'),...(group?JSON.parse(group.approvals):[]),...JSON.parse(r.approvals)]
  return once(all)
}
const same=(x,y)=>x.point===y.point&&x.action===y.action
export const once=list=>list.filter((x,i)=>list.findIndex(y=>same(x,y))===i)
// What one set of conditions asks for and another does not. Only the person may make it so.
export const dropped=(before,after)=>before.filter(x=>!after.some(y=>same(x,y)))
export const modeOf=(b,r)=>r.mode||(r.group_id&&b.db.value('SELECT mode FROM items WHERE id=?',r.group_id))||b.settings.get('mode')
// Left to another program, or only shown. The board starts nobody for it, whoever asked before.
export const elsewhere=(b,r)=>['external','board'].includes(modeOf(b,r))
// The conditions that really hold. A card that only shows another program's work has none.
export const conditions=(b,r)=>modeOf(b,r)==='board'?[]:requirements(b,r)
export const openTasks=(b,id)=>b.db.all("SELECT number FROM items WHERE group_id=? AND status NOT IN ('done','canceled') ORDER BY number",id).map(x=>x.number)
// Trimmed, since a request stores what it was asked for trimmed and both must give one digest.
export const contentOf=(r,point,text='')=>(point==='start'?[r.title,r.body,r.criteria]:[r.title,r.criteria,text]).join('\n\n').trim()
// The approvals still missing at this point. Asking makes the request, once for one content.
export function needed(b,r,point,text,{ask=true}={}){
  if(!requirements(b,r).some(x=>x.point===point))return []
  const content=contentOf(r,point,text),digest=b.digest(point,'','',content)
  const last=b.db.get('SELECT number,status,digest FROM approvals WHERE item_id=? AND point=? ORDER BY requested_at DESC,number DESC LIMIT 1',r.id,point)
  if(last?.digest===digest&&last.status==='approved')return []
  if(last?.digest===digest&&['pending','held','rejected'].includes(last.status))return [{number:last.number,status:last.status}]
  if(!ask)return [{status:'none'}]
  return [{number:b.requestApproval({item:r.id,point,content}).number,status:'pending'}]
}
// The required answers a task still lacks, its own and those of its group.
const unanswered=(b,r)=>b.db.all("SELECT number FROM questions WHERE status='open' AND required=1 AND item_id IN (?,?) ORDER BY number",r.id,r.group_id||r.id).map(q=>({kind:'question',question:q.number,text:'답변 '+q.number}))
// An approval for one action stops only that action, so only the worker that asked for it waits.
const undecided=(b,r)=>b.db.all("SELECT a.number FROM approvals a JOIN runs u ON u.item_id=a.item_id AND u.ended_at IS NULL AND a.requested_by='ai:'||u.session WHERE a.item_id=? AND a.point='action' AND a.status IN ('pending','held') ORDER BY a.number",r.id).map(a=>({kind:'approval',approval:a.number,text:'승인 '+a.number}))
// What the worker of this task waits for from the person. One that waits has not stopped for no reason.
export const awaited=(b,r)=>[...unanswered(b,r),...undecided(b,r)]
export function blockers(b,r){
  const list=[]
  if(closed(r))return [{kind:'closed',text:'끝난 작업'}]
  for(const p of b.db.all(`SELECT DISTINCT i.number,i.status,i.title FROM links l JOIN items i ON i.id=l.to_id WHERE l.kind='needs' AND l.from_id IN (?,?) AND i.status<>'done' ORDER BY i.number`,r.id,r.group_id||r.id))
    list.push({kind:'needs',item:p.number,text:'선행 #'+p.number+(p.status==='canceled'?' 취소됨. 선행 관계를 고치세요':'')})
  list.push(...unanswered(b,r))
  if(r.type==='task')for(const a of needed(b,r,'start','',{ask:false}))list.push({kind:'approval',approval:a.number??null,text:a.status==='rejected'?'착수 반려됨':'착수 승인'})
  if(r.group_id){
    const g=b.db.get('SELECT * FROM items WHERE id=?',r.group_id)
    if(g.status==='held')list.push({kind:'group_held',item:g.number,text:'과제 #'+g.number+' 보류'})
    const max=b.settings.get('maxGroups')
    if(max&&g.status==='waiting'&&busyGroups(b)>=max)list.push({kind:'group_limit',item:g.number,text:'동시에 진행할 과제 수 '+max+'개가 찼음'})
  }
  if(r.status==='held'){
    if(r.resume_on==='ready')list.push(...undecided(b,r))
    if(r.resume_on==='manual')list.push({kind:'held',text:'사용자가 재개할 때까지'})
    else if(r.resume_on==='event')list.push({kind:'held',text:r.hold_reason||'외부 조건'})
    else if(r.resume_on==='time'&&r.resume_at>b.now)list.push({kind:'held',at:r.resume_at,text:'재개 시각까지'})
  }
  return list
}
// Why nobody is given this task by itself, from how it is set. Not a reason to hold it: a person may
// still take it. One that was asked for, or that was already given out, needs no automatic mode. A task
// left to others is not begun either way, but a chat of the board that waits in it still goes on.
const byOthers={manual:'직접 실행하는 작업',external:'외부 자동화가 실행하는 작업',board:'현황 표시만 하는 작업'}
export function unassigned(b,r,{own,executors=b.settings.get('executors')}={}){
  const mode=own?.session||(own||r.request)&&!elsewhere(b,r)?'auto':modeOf(b,r)
  if(mode!=='auto')return {kind:'mode',text:byOthers[mode]}
  if(!r.role)return {kind:'role',text:'맡을 역할을 정해야 함'}
  if(!executors[r.role])return {kind:'executor',text:r.role+' 역할의 실행 방법을 정해야 함'}
  return null
}
// Groups at work. One that only waits for the person to look or to approve is not counted.
export function busyGroups(b){
  return b.db.value(`SELECT count(*) FROM items g WHERE g.type='group' AND g.status='active' AND NOT (
    (EXISTS(SELECT 1 FROM approvals a WHERE a.item_id=g.id AND a.status IN ('pending','held')) OR EXISTS(SELECT 1 FROM questions q WHERE q.item_id=g.id AND q.status='open'))
    AND NOT EXISTS(SELECT 1 FROM items t WHERE t.group_id=g.id AND (t.status='active' OR t.status='waiting' AND NOT EXISTS(SELECT 1 FROM questions q WHERE q.item_id=g.id AND q.status='open' AND q.required=1))))`)
}
// Follows its tasks: starts with the first, and ends with the last when it is set to.
export function groupMoved(b,id){
  const g=b.db.get('SELECT * FROM items WHERE id=?',id)
  if(!g||closed(g))return
  const n=b.db.get("SELECT count(*) total,sum(status='done') done,sum(status IN ('done','canceled')) closed,sum(status='active') active FROM items WHERE group_id=?",id)
  if(g.status==='waiting'&&(n.active||n.done)){
    b.db.update('items',id,{status:'active',started_at:b.now,updated_at:b.now,version:g.version+1})
    b.event('status',id,'',{from:'waiting',to:'active'})
  }
  if(g.completion!=='auto'||!n.done||n.closed!==n.total||g.status==='held')return
  const text='소속 작업 '+n.done+'개 완료'
  if(needed(b,g,'complete',text).length){b.db.update('items',id,{summary:text});return}
  b.db.update('items',id,{status:'done',finished_at:b.now,summary:text,updated_at:b.now,version:g.version+2})
  b.event('status',id,text,{from:'active',to:'done'})
}
