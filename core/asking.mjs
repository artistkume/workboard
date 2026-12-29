import {randomUUID} from 'node:crypto'
import {refuse} from './error.mjs'
import {clean,find,finish} from './items.mjs'
import {closed,contentOf,openTasks} from './rules.mjs'
import {attach} from './files.mjs'

const get=(b,table,ref)=>b.db.get(`SELECT * FROM ${table} WHERE number=? OR id=?`,Number(String(ref??'').replace('#',''))||0,String(ref??''))||refuse('not_found',(table==='questions'?'질문':'승인 요청')+'을 찾지 못했습니다.',{ref:ref??null})

// A question asks for information or a judgment. Only a task that says it needs the answer waits.
export function ask(b,{item,title,body='',choices=[],recommend,why='',required=false,priority=0,files=[],key,kind='question'}){
  const at=item!==undefined?find(b,item):undefined
  if(key){
    const old=b.db.get("SELECT number FROM questions WHERE key=? AND status='open'",key)
    if(old)return {status:'already',number:old.number}
  }
  if(!Array.isArray(choices)||choices.length>12)refuse('bad_value','선택지는 12개까지입니다.')
  const list=choices.map(x=>clean(x,500,'선택지',{empty:false}))
  if(recommend!=null&&!(Number.isInteger(recommend)&&recommend>=1&&recommend<=list.length))refuse('bad_value','추천은 선택지 번호입니다. 1부터 적으세요.')
  if(required&&!at)refuse('bad_value','답을 기다릴 작업을 item에 적어 주세요.')
  const row={id:randomUUID(),number:b.db.number(),kind,item_id:at?.id??null,title:clean(title??'',200,'질문',{line:true,empty:false}),body:clean(body,20000,'설명'),choices:JSON.stringify(list),recommend:recommend??null,why:clean(why,4000,'추천 이유'),required:+!!required,priority:priority|0,asked_by:b.actor.name,asked_at:b.now,key:key??null}
  b.db.insert('questions',row)
  for(const f of files)attach(b,{...f,question:row.id})
  b.event(kind==='problem'?'problem':'question.asked',at?.id,row.title,{number:row.number,required:!!required})
  return {status:'asked',number:row.number}
}
export function answer(b,{question,choice,text=''}){
  const q=get(b,'questions',question)
  if(q.status!=='open')return {status:q.status==='answered'?'already':'withdrawn',number:q.number}
  if(['ai','external'].includes(b.actor.kind)&&q.asked_by===b.actor.name)refuse('not_allowed','자기 질문에는 답할 수 없습니다.')
  const list=JSON.parse(q.choices),said=clean(text,20000,'답변')
  if(choice!=null&&!(Number.isInteger(choice)&&choice>=1&&choice<=list.length))refuse('bad_value','선택지 번호를 확인하세요.')
  if(choice==null&&!said&&q.kind==='question')refuse('empty','선택하거나 답을 적어 주세요.')
  b.db.update('questions',q.id,{status:'answered',choice:choice??null,answer:said,answered_by:b.actor.name,answered_at:b.now})
  b.event('question.answered',q.item_id,[choice&&choice+'. '+list[choice-1],said].filter(Boolean).join(' / ').slice(0,1000),{number:q.number,required:!!q.required})
  return {status:'answered',number:q.number}
}
export function withdraw(b,{question,key}){
  const q=key?b.db.get("SELECT * FROM questions WHERE key=? AND status='open'",key):get(b,'questions',question)
  if(!q||q.status!=='open')return {status:'already'}
  b.db.update('questions',q.id,{status:'withdrawn'})
  b.event('question.withdrawn',q.item_id,q.title,{number:q.number})
  return {status:'withdrawn',number:q.number}
}
export function arrange(b,{question,priority,archived}){
  const q=get(b,'questions',question)
  b.db.update('questions',q.id,{priority:priority??q.priority,archived:archived===undefined?q.archived:+!!archived})
  b.event('question.arranged',q.item_id,'',{number:q.number})
  return {status:'saved',number:q.number}
}

// An approval permits one act on one thing with one content. It is asked again when any of the
// three changes, and it is spent once.
const act=(action,target,content)=>({action:clean(action,100,'행위',{line:true}),target:clean(target,500,'대상'),content:clean(content,200000,'내용')})
export function requestApproval(b,{item,point='action',action='',target='',content,why='',files=[]}){
  const at=item!==undefined?find(b,item):undefined
  if(!['start','action','complete'].includes(point))refuse('bad_value','point는 start, action, complete 중 하나입니다.')
  const x=act(action,target,content??''),digest=b.digest(point,x.action,x.target,x.content)
  if(!x.content||point==='action'&&!x.action)refuse('empty',(x.content?'행위':'내용')+'을(를) 적어 주세요.',{field:x.content?'action':'content'})
  const same=b.db.get('SELECT * FROM approvals WHERE item_id IS ? AND point=? AND action=? AND target=? ORDER BY requested_at DESC,number DESC LIMIT 1',at?.id??null,point,x.action,x.target)
  if(same?.digest===digest&&!same.used_at&&same.status!=='replaced')return {status:same.status==='approved'?'approved':same.status==='rejected'?'rejected':'already',number:same.number}
  // What was permitted before the change is not permitted any more, even if nobody used it yet.
  if(same&&!same.used_at&&['pending','held','approved'].includes(same.status))b.db.update('approvals',same.id,{status:'replaced'})
  const row={id:randomUUID(),number:b.db.number(),item_id:at?.id??null,point,...x,digest,why:clean(why,4000,'이유'),requested_by:b.actor.name,requested_at:b.now}
  b.db.insert('approvals',row)
  for(const f of files)attach(b,{...f,approval:row.id})
  b.event('approval.requested',at?.id,x.action||(point==='start'?'착수':'완료'),{number:row.number,point,target:x.target})
  return {status:'requested',number:row.number}
}
export function decide(b,{approval,decision,note='',quote}){
  const a=get(b,'approvals',approval)
  if(!['approved','rejected','held'].includes(decision))refuse('bad_value','decision은 approved, rejected, held 중 하나입니다.')
  let by=b.actor.name
  if(b.actor.kind==='ai'){
    if(!b.settings.get('approvals.viaChat'))refuse('not_allowed','승인은 사용자가 작업판에서 합니다.')
    // A chat that works on tasks, or that asked, never decides. One that talks with the person may
    // write down what was said, in the person's words.
    if(a.requested_by===by||b.db.value('SELECT 1 FROM runs WHERE session=? LIMIT 1',b.actor.id??null))refuse('not_allowed','작업을 맡았거나 요청한 AI는 승인을 기록할 수 없습니다.')
    const said=clean(quote??'',2000,'사용자의 말',{empty:false})
    note=[note,'사용자의 말: '+said].filter(Boolean).join('\n')
    by='user via '+by
  }else if(b.actor.kind!=='user')refuse('not_allowed','승인은 사용자가 합니다.')
  if(!['pending','held'].includes(a.status))return {status:'already',decision:a.status,number:a.number}
  const r=a.item_id&&find(b,a.item_id)
  if(r&&a.point!=='action'){
    const now=b.digest(a.point,'','',contentOf(r,a.point,r.summary||'')),more=a.point==='complete'&&r.type==='group'&&openTasks(b,r.id).length
    if(now!==a.digest||more){
      b.db.update('approvals',a.id,{status:'replaced'})
      b.event('approval.replaced',r.id,'',{number:a.number})
      // A group with new work asks again when that is done.
      if(!closed(r)&&!more)requestApproval(b,{item:r.id,point:a.point,content:contentOf(r,a.point,r.summary||''),why:'내용이 바뀌어 다시 요청함'})
      return {status:'changed',number:a.number,message:'요청한 뒤 내용이 바뀌었습니다. 새 요청을 확인하세요.'}
    }
  }
  b.db.update('approvals',a.id,{status:decision,decided_by:by,decided_at:b.now,note:clean(note,4000,'의견')})
  b.event('approval.decided',a.item_id,note.slice(0,500),{number:a.number,decision,point:a.point,by})
  if(r&&a.point==='complete'&&decision!=='held'&&!closed(r)){
    if(decision==='approved')finish(b,r,r.summary||'')
    // Sent back to whoever holds it, with the reason.
    else if(r.status==='held')b.db.update('items',r.id,{hold_reason:'완료 반려: '+(note||'의견 없음'),resume_on:'ready'})
  }
  return {status:decision,number:a.number}
}
// The program that acts asks here just before it acts. The first one with this approval gets it.
// What it is about to do has to be told in full: what is left out counts as different.
export function use(b,{approval,item,action='',target='',content='',key}){
  const at=item!==undefined?find(b,item).id:null,use=clean(key??'',200,'key',{line:true,empty:false}),x=act(action,target,content)
  const a=approval!==undefined?get(b,'approvals',approval):b.db.get("SELECT * FROM approvals WHERE item_id IS ? AND point='action' AND action=? AND target=? ORDER BY requested_at DESC,number DESC LIMIT 1",at,x.action,x.target)
  if(!a)return {allowed:false,reason:'none',message:'승인 요청이 없습니다.'}
  if(a.point!=='action')refuse('bad_value','행위 승인만 사용할 수 있습니다.')
  if(at&&a.item_id!==at||b.digest('action',x.action,x.target,x.content)!==a.digest)return {allowed:false,reason:'changed',number:a.number,message:'승인받은 대상이나 내용과 다릅니다.'}
  if(a.item_id&&find(b,a.item_id).status==='canceled')return {allowed:false,reason:'canceled',number:a.number,message:'취소된 작업입니다.'}
  if(a.status!=='approved')return {allowed:false,reason:a.status,number:a.number}
  if(a.used_at)return {allowed:false,reason:'used',number:a.number,same:a.used_key===use,used_at:a.used_at,result:a.result,message:'이미 실행에 쓰인 승인입니다. 결과를 모르면 실제 처리 여부를 먼저 확인하세요.'}
  b.db.update('approvals',a.id,{used_at:b.now,used_by:b.actor.name,used_key:use})
  b.event('approval.used',a.item_id,a.action,{number:a.number,key:use})
  return {allowed:true,number:a.number}
}
export function used(b,{approval,key,result}){
  const a=get(b,'approvals',approval)
  if(!a.used_at||a.used_key!==key)refuse('not_allowed','이 승인을 사용한 쪽만 결과를 적을 수 있습니다.')
  if(a.result)return {status:'already',result:a.result}
  b.db.update('approvals',a.id,{result:clean(result??'',4000,'결과',{empty:false})})
  b.event('approval.result',a.item_id,result.slice(0,300),{number:a.number})
  return {status:'saved',number:a.number}
}
