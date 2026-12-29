import fs from 'node:fs'
import path from 'node:path'
import {inside} from '../core/place.mjs'
import {sha} from './source.mjs'
import {merge} from './handoff.mjs'
import {convertSettings,kindTable,ownerSlot,roleOk} from './settings.mjs'
import {kindOf,mentioned,resolve} from './files.mjs'

// Turns what was read into rows of the new database. It writes nothing and asks nobody, so a
// plan shows exactly what applying would do. docs/migration.md has the table in words.
export const HELD='이전 전 담당 확인 필요'
const closed=r=>['done','canceled'].includes(r.status)
const statusOf={예정:'waiting','선행 대기':'waiting','진행 중':'active','답변 대기':'held','결과 대기':'held',막힘:'held',완료:'done',취소:'canceled'}
const priorities={urgent:2,high:1,normal:0,low:-1}
const outcomes={passed:'done',made:'done',refused:'done',technical:'failed',temporary:'returned',decision:'returned',partial:'returned',left:'returned',returned:'returned',limit:'returned',taken:'handed_over',gone:'lost'}
// Fields with a place of their own in the new database. Every other one stays in extra.legacy.
const moved=['id','number','title','version','status','phase','createdAt','links','events','depends','definition','reports','attempts','listed','sourceId','inDoc','fromDoc','under']
const ai=id=>/^[\w.:@/+ -]{1,120}$/.test(id||'')?'ai:'+id:'3.x'
const line=(s,n)=>String(s||'').replace(/\s+/g,' ').trim().slice(0,n)
const json=JSON.stringify
const filled=o=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==undefined&&v!==null&&v!==''&&v!==false&&!(typeof v==='object'&&!Object.keys(v).length)))
const joined=(...parts)=>parts.filter(Boolean).join('\n\n')

export function convert(raw,now=Date.now()){
  const {state,at:{root}}=raw,tasks=merge(raw),byId=new Map(tasks.map(r=>[r.id,r]))
  const out={items:[],links:[],tags:[],runs:[],events:[],records:[],record_items:[],questions:[],approvals:[],attachments:[],schedules:[],settings:{}},review=[],numbered=[]
  const note=(code,text,r)=>review.push({code,...(r?{item:r.number}:{}),text})
  const kinds=kindTable(raw),slots=raw.config?.slots?.map(s=>s.name),usedSlots=new Set(),usedKinds=new Set()
  let number=tasks.reduce((n,r)=>Math.max(n,r.number),0)
  const firstAt=r=>r.createdAt||r.events[0]?.at||now,lastAt=r=>r.events.at(-1)?.at||firstAt(r)
  const linked=new Set(),link=(a,b,kind)=>{const k=a+b+kind;if(a!==b&&!linked.has(k)){linked.add(k);out.links.push({from_id:a,to_id:b,kind})}}

  // Numbers of what had none follow in the order of time, after those of the tasks.
  const add=(table,row,at)=>{const x={...row,[table==='records'?'at':table==='questions'?'asked_at':'requested_at']:at};numbered.push({table,row:x,at});return x}
  const record=(id,type,item,body,at,{title='',author='3.x',extra={},replaces=null}={})=>
    add('records',{id:'legacy-'+id,type,item_id:item??null,title:line(title,200),body:String(body||'').trim()||'(내용 없음)',author,replaces,key:'legacy:'+id,extra:json(extra)},at)
  // Kept only as history: 'replaced' can neither be used nor stand in for an approval now.
  const approval=(id,item,point,action,target,content,why,at,rest={})=>
    add('approvals',{id:'legacy-'+id,item_id:item??null,point,action,target,content,digest:sha(json([point,action,target,content])),why,status:'replaced',requested_by:'3.x',...rest},at)
  const filed=new Set()
  function attach(owner,ref,{title='',purpose='reference',kind,copy=true,at=now,by='3.x',task}={}){
    const key=json([owner,ref,purpose])
    if(filed.has(key))return
    filed.add(key)
    const found=copy&&resolve(root,ref),inRoot=found&&root&&inside(root,found)
    if(copy&&!found)note('missing-file','파일을 찾지 못함: '+ref,task)
    out.attachments.push({id:'legacy-file-'+(out.attachments.length+1),...owner,purpose,kind:kind||kindOf(ref),title:line(title,200),location:inRoot?path.relative(root,found).replaceAll('\\','/'):ref,added_by:by,at,...(found?{from:found}:{})})
    return found
  }
  const texts=(owner,text,opts)=>{for(const ref of mentioned(text))attach(owner,ref,opts)}

  // Goals and parent tasks. A goal waits for its parents, as 3.x asked about it only after them.
  const plan=state.plan||{},goals=plan.goals||[],parents=plan.parents||[],groupId=id=>'legacy-group-'+id
  const cardsOf=new Map(parents.map(p=>[p.id,[]]))
  for(const r of tasks)if(r.under)cardsOf.get(r.under)?.push(r)
  const stateOf=p=>{
    const cards=cardsOf.get(p.id).filter(r=>r.status!=='canceled'),open=cards.some(r=>!closed(r)),check=cards.find(r=>r.confirms)
    return check?.status==='done'&&!open?'done':cards.some(r=>r.status==='done'||r.status==='working')?'active':'waiting'
  }
  const group=(x,status,cards,extra)=>{
    const from=cards.length?Math.min(...cards.map(firstAt)):now,to=cards.length?Math.max(...cards.map(lastAt)):now
    out.items.push({id:groupId(x.id),number:++number,type:'group',title:line(x.name,200)||x.id,criteria:x.doneWhen||'',status,completion:'explicit',created_by:'3.x',created_at:from,updated_at:to,
      started_at:status==='waiting'?null:from,finished_at:status==='done'?to:null,extra:json({legacy:{...x,...extra}})})
  }
  for(const g of goals)group(g,{done:'done',now:'active'}[g.state]||'waiting',parents.filter(p=>p.goal===g.id).flatMap(p=>cardsOf.get(p.id)),{goal:true})
  for(const p of parents){
    group(p,stateOf(p),cardsOf.get(p.id))
    if(goals.some(g=>g.id===p.goal))link(groupId(p.goal),groupId(p.id),'needs')
    else if(p.goal==='together'&&plan.together)out.tags.push({item_id:groupId(p.id),name:line(plan.together,40)})
  }

  const queue=state.queue||[],outbox=state.outbox||{},questionsOf=new Map()
  for(const x of state.items)if(x.type==='ask'&&x.taskId){if(!questionsOf.has(x.taskId))questionsOf.set(x.taskId,[]);questionsOf.get(x.taskId).push(x)}
  const events=[]
  for(const r of tasks){
    const owner={item_id:r.id},about={task:r,at:lastAt(r)},open=!closed(r),workers=r.links.filter(l=>l.kind==='worker').map(l=>l.ref),holding=r.links.filter(l=>['worker','recipient'].includes(l.kind)).map(l=>l.ref)
    const legacy=filled(Object.fromEntries(Object.entries(r).filter(([k])=>!moved.includes(k))))
    if(r.definition?.resources?.length)legacy.resources=r.definition.resources
    const others=r.links.filter(l=>!['worker','question'].includes(l.kind))
    if(others.length)legacy.links=others

    // Who does it and what sort of work it is.
    let role=null,mode=null,category=null
    if(r.slot===ownerSlot){mode='manual';out.tags.push({item_id:r.id,name:ownerSlot})}
    else if(r.slot&&roleOk(r.slot)&&(!slots||slots.includes(r.slot))){role=r.slot;usedSlots.add(r.slot)}
    else if(open)note('slot',r.slot?'지금 설정에 없는 슬롯 "'+r.slot+'"':'슬롯이 정해지지 않음',r)
    const kind=r.kind&&Object.hasOwn(kinds,r.kind)?kinds[r.kind]:undefined
    if(kind){category=kind.name;usedKinds.add(kind.name);if(kind.owner)mode='manual'}
    else if(r.kind)note('kind','뜻을 알 수 없는 종류 "'+r.kind+'"',r)
    const system=r.system??(Object.entries(raw.systems||{}).find(([,ids])=>Array.isArray(ids)&&ids.includes(r.number))?.[0]||/^\[([^\]]+)\]/.exec(r.title)?.[1])
    if(system&&(r.system||system.split(', ').every(x=>Object.hasOwn(raw.systems||{},x))))for(const name of system.split(', ')){
      if(name.length>40)note('system','태그로 쓰기에 긴 시스템 이름 "'+name+'"',r)
      else out.tags.push({item_id:r.id,name})
    }

    // What it waits for.
    for(const id of r.depends){
      if(byId.has(id))link(r.id,id,'needs')
      else note('missing-dependency','선행 작업이 원본에 없음: '+id,r)
    }
    const parent=r.under&&parents.find(p=>p.id===r.under)
    if(r.under&&!parent){note('missing-group','상위 작업이 원본에 없음: '+r.under,r);legacy.under=r.under}
    if(open&&parent&&r.confirms)for(const k of cardsOf.get(parent.id))if(!closed(k)&&!k.confirms)link(r.id,k.id,'needs')
    const after=(r.after||'').split(',')
    if(open&&parent&&after.includes('parents'))for(const p of parents)if(p!==parent&&p.goal===parent.goal)link(r.id,groupId(p.id),'needs')
    if(open&&after.includes('main'))note('after-main','선행 작업이 본편에 들어간 뒤 시작하는 조건. 4.x에는 없으므로 선행 완료만 기다림',r)
    if(byId.has(r.followupOf))link(r.id,r.followupOf,'follows')
    for(const id of [r.reviews,r.mends,...(r.looks||[])])if(byId.has(id))link(r.id,id,'related')

    // Runs. 3.x kept at most forty of each task, and a linked chat without one ran as well.
    const box=outbox[r.id],booked=queue.find(q=>q.id===r.id),runs=[]
    const eventAt=(kind,start)=>r.events.find(e=>e.kind===kind&&e.detail.startsWith(start))?.at
    const run=(chat,start,end,rest)=>runs.push({id:'legacy-run-'+r.number+'-'+(runs.length+1),item_id:r.id,status:'ended',session:chat||null,role,folder:state.dispatched?.[chat]||null,started_at:start,ended_at:Math.max(start,end),...rest})
    for(const a of r.attempts||[])run(a.chat,a.at||firstAt(r),a.end||(open?now:lastAt(r)),{executor:a.key?.split('/')[0]||'ai',model:a.key||null,origin:'auto',outcome:outcomes[a.ending]||null,reason:a.end?a.reason||null:'이전할 때 끝나지 않은 실행',detail:json({legacy:a})})
    for(const chat of workers)if(!(r.attempts||[]).some(a=>a.chat===chat)){
      const auto=!!(state.dispatched?.[chat]||state.automaticChats?.[chat]),start=eventAt('link','담당 채팅 '+chat.slice(0,8))||firstAt(r)
      const model=workers.length===1&&r.lastModel||null
      run(chat,start,open?now:lastAt(r),{executor:model?.split('/')[0]||'ai',model,origin:auto?'auto':'manual',outcome:r.status==='done'?'done':null,reason:open?'이전할 때 끝나지 않은 실행':null,detail:json({legacy:filled({chat,assignment:state.assignments?.[chat],excluded:r.excluded?.includes(chat)})})})
    }
    out.runs.push(...runs)

    // Its state. Nothing goes on as if a worker still had it: whoever looks decides.
    const asks=(questionsOf.get(r.id)||[]).filter(x=>!x.closed),conditions=[]
    const bound=r.wait&&r.depends.some(id=>{const p=byId.get(id);return p&&(r.waitBinding?.parent===id&&r.waitBinding.label===r.wait||r.wait===p.title||['#'+p.number,'#'+p.number+' 완료',p.number+'번 완료','#'+p.number+' done','#'+p.number+' complete'].includes(r.wait))})
    let status=closed(r)?r.status:'waiting',hold={}
    if(open){
      const busy=r.status==='working'||r.inProgress||holding.length||box?.pending||booked?.running||booked?.error||(r.attempts||[]).some(a=>!a.end)
      const stopped=r.pile?.state==='made'?'합본 검사를 기다리던 작업. 반영 여부 확인 필요':r.pile?.state==='back'?'합본 검사에서 돌아온 작업. 고칠 내용 확인 필요':
        r.outcome?.kind==='failed'?'검증에 실패한 작업. 다시 할지 확인 필요':r.outcome?.kind==='partial'?'일부만 반영된 작업. 남은 일 확인 필요':
        r.status==='paused'?'결과를 기다리던 작업. 완료 여부 확인 필요':r.status==='blocked'?'막혀 있던 작업. 원인 확인 필요':r.removed||!r.listed&&!r.automatic&&!r.definition&&!r.publish?'인계 문서에서 빠진 작업. 완료 여부 확인 필요':
        r.status==='needs_you'&&!asks.length?'답을 기다리던 작업. 원본에 질문이 없어 확인 필요':r.until==='talk'?'기획 논의를 기다리던 작업':''
      if(r.wait&&!bound)conditions.push(r.wait)
      else if(r.manualPhase==='waiting'&&!r.wait)conditions.push(r.note||'대기 조건 확인')
      if(r.until==='away')conditions.push('사용자가 PC를 비운 뒤')
      const day=/^\d{4}-\d\d-\d\d$/.test(r.until||'')?+new Date(r.until+'T00:00:00'):0
      if(day>now)conditions.push(r.until+'부터')
      if(busy||stopped)hold={resume_on:'manual',hold_reason:[busy?HELD:stopped,...conditions].join(' / ')}
      else if(conditions.length)hold=day>now&&conditions.length===1?{resume_on:'time',resume_at:day,hold_reason:conditions[0]}:{resume_on:'event',hold_reason:conditions.join(' / ')}
      if(hold.resume_on)status='held'
      if(busy)note('running','진행 중이던 작업. 담당 세션 '+(holding.join(', ')||'기록 없음'),r)
      else if(stopped)note('stopped',stopped,r)
      if(/^emergency-/.test(r.until||''))note('until','긴급 #'+r.until.slice(10)+' 작업을 먼저 기다리던 조건을 풀었음',r)
      if(r.emergency)note('emergency','긴급 표시를 가장 높은 우선순위로 옮김',r)
      // What the whole slot shares is told once with the settings.
      const own=(r.definition?.resources||[]).filter(x=>!raw.config?.slots?.find(s=>s.name===r.slot)?.resources?.includes(x))
      if(own.length)note('resources','공유 자원 '+own.join(', '),r)
      if(busy||r.progress){
        const p=r.progress||{},who=holding.map(id=>'- '+id+[runs.findLast(x=>x.session===id)?.model,state.dispatched?.[id]].filter(Boolean).map(x=>' / '+x).join(''))
        record('handover-'+r.number,'handover',r.id,joined(busy&&'작업판 3.x에서 진행 중이던 작업입니다. 실제 상태를 확인한 뒤 재개하세요.',who.length&&'담당 세션\n'+who.join('\n'),
          p.did&&'한 일\n'+p.did,p.checks?.body&&'검사\n'+p.checks.body,p.next&&'다음 할 일\n'+p.next,(p.branch||p.commit)&&'브랜치 '+(p.branch||'-')+' / 커밋 '+(p.commit||'-')),now,{title:'이전 전 진행 상태',author:'migration',extra:{legacy:filled({progress:r.progress,outbox:box,holding})}})
      }
    }
    if(r.doneInDoc)note('done-in-doc','인계 문서의 완료 구역에 있어 완료로 옮김',r)

    // Approvals still to come are asked again. What was once approved is never one now.
    const needs=open?[...(r.gate?[{point:'start'}]:[]),...(r.awaitApproval?[{point:'complete'}]:[])]:[]
    if(needs.length)note('approval','승인이 필요한 작업. '+needs.map(x=>x.point==='start'?'착수':'완료').join(', ')+' 승인을 다시 받음',r)
    if(r.approvedChoice){
      const x=state.items.find(x=>x.id===r.approvedChoice.question)
      const a=approval('choice-'+r.number,r.id,'action',(r.approvalRule?.label||'시안')+' 승인',line(x?.title,500),joined(x?.title||'질문 원본 없음',x?.body,x?.choices?.join('\n')),'3.x에서 받은 승인',lastAt(r),{decided_by:'user',decided_at:r.events.findLast(e=>e.kind==='answer')?.at||lastAt(r),note:r.approvedChoice.answer})
      for(const ref of x?.images||[])attach({approval_id:a.id},ref,{...about,title:x.title})
    }
    if(r.userCompletion)approval('completion-'+r.number,r.id,'complete','','',joined(r.title,r.definition?.body,r.note),'근거가 부족해 사용자가 직접 완료함',r.userCompletion.at,{decided_by:'user',decided_at:r.userCompletion.at,note:'사용자 확인으로 완료'})
    for(const [name,q] of [['queue',booked],['reservation',r.reservation?.ticket!==booked?.ticket&&r.reservation],['retry',r.retryPlan]])if(q){
      const a=approval(name+'-'+r.number,r.id,'action',name==='retry'||q.retry?'재검사 실행':'예약 실행',[q.label||q.model,q.effort,q.worktree].filter(Boolean).join(' / '),joined(q.title,q.text,json(q)),'3.x의 일회용 실행 승인',eventAt('queue','')||lastAt(r))
      if(!q.brief)continue
      const file=attach({item_id:r.id,approval_id:a.id},q.brief,{...about,title:'위임문'})
      if(file&&q.content&&sha(fs.readFileSync(file))!==q.content)note('brief','승인한 뒤 위임문이 바뀜: '+q.brief,r)
    }

    // What came out of it.
    const report=state.inbox?.[r.id]
    for(const [chat,x] of Object.entries(r.reports||{})){
      if(!x.body)continue
      const {body,...rest}=x,when=r.events.findLast(e=>e.kind==='result'&&e.detail.endsWith(body.slice(0,1800)))?.at||lastAt(r),id='report-'+r.number+'-'+chat
      record(id,'result',r.id,joined(body,x.submitted?.remaining&&'남은 일\n'+x.submitted.remaining),when,{title:'담당이 제출한 결과',author:ai(chat),extra:{legacy:{chat,...rest}}})
      if(x.submitted?.commit)attach(owner,x.submitted.commit,{purpose:'result',kind:'commit',copy:false,at:when,by:ai(chat)})
      texts(owner,body,{...about,purpose:'result'})
    }
    if(report){
      const {body,images=[],labels=[],...rest}=report,x=record('inbox-'+r.number,'result',r.id,body,report.at||lastAt(r),{title:'완료 보고',author:ai(report.sources?.[0]?.chat),extra:{legacy:rest}})
      images.forEach((ref,i)=>attach({item_id:r.id,record_id:x.id},ref,{...about,title:labels[i],purpose:'result'}))
      texts(owner,body,{...about,purpose:'result'})
    }
    if(open&&r.outcome)record('outcome-'+r.number,'result',r.id,joined(r.outcome.kind==='failed'?'검증 실패':'부분 반영',r.outcome.body,r.outcome.remaining&&'남은 일\n'+r.outcome.remaining),lastAt(r),{title:'이전 전 마지막 결과',extra:{legacy:r.outcome}})
    if(r.integrated?.hash)attach(owner,r.integrated.hash,{purpose:'result',kind:'commit',title:'반영 커밋',copy:false,at:lastAt(r)})
    for(const file of new Set((r.designRefs||[]).map(d=>d.path)))attach(owner,file,{kind:'document',title:path.basename(file)+' '+r.designRefs.filter(d=>d.path===file).map(d=>d.line+'행').join(', '),copy:false,at:firstAt(r)})
    texts(owner,r.definition?.body,about)

    const guide=raw.details&&[r.id,r.sourceId,r.title].map(k=>k&&Object.hasOwn(raw.details,k)?raw.details[k]:undefined).find(Boolean)
    const body=r.definition?.body&&r.definition.body!==r.title?r.definition.body:''
    const promised=(state.decisions?.list||[]).filter(d=>open&&d.state==='open'&&d.card===r.id)
    const finish=r.events.findLast(e=>e.kind==='status'&&e.detail.startsWith(r.status==='done'?'완료':'취소'))?.at||r.userCompletion?.at||lastAt(r)
    const started=[...runs.map(x=>x.started_at),r.events.find(e=>e.kind==='status'&&e.detail.startsWith('진행 중'))?.at].filter(Boolean)
    out.items.push({id:r.id,number:r.number,type:'task',title:line(r.title,200)||'제목 없음',body:joined(r.title.length>200&&r.title,body,guide?.summary,guide?.action),
      criteria:[...(guide?.checks||[]).map(x=>'- '+x),...promised.map(d=>'- '+d.id+' '+d.text)].join('\n'),status,priority:r.emergency?2:priorities[r.rank]??0,category,group_id:parent?groupId(parent.id):null,role,mode,
      approvals:json(needs),...hold,summary:closed(r)?r.note||line(report?.body,300)||null:null,ack:+(r.status==='done'&&!!report),acked_at:r.status==='done'&&report&&(!report.unread||state.hidden?.[r.id])?report.at||lastAt(r):null,
      created_by:r.creator?ai(r.creator):'3.x',created_at:firstAt(r),updated_at:lastAt(r),started_at:started.length?Math.min(...started):null,finished_at:closed(r)?finish:null,version:Math.max(1,r.version||1),extra:json(Object.keys(legacy).length?{legacy}:{})})
    if(!r.createdAt&&!r.events.length)note('time','등록 시각을 알 수 없어 이전한 시각을 적음',r)

    // The clock of a PC may have gone back, but what happened to one task keeps its order.
    let last=0
    for(const e of r.events){
      last=Math.max(last,e.at)
      const to=e.kind==='status'&&statusOf[e.detail.split(' / ')[0]]
      events.push({sort:last,at:e.at,item_id:r.id,actor:'3.x',kind:['created','status'].includes(e.kind)?e.kind:'legacy.'+e.kind,text:e.detail||'',data:json({was:e.kind,version:e.version,...(to?{to}:{}),...(e.kind==='created'?{type:'task'}:{})})})
    }
    if(status==='held')events.push({sort:now,at:now,item_id:r.id,actor:'migration',kind:'status',text:hold.hold_reason,data:json({to:'held',on:hold.resume_on})})
    // A booking had no hour. It ran when a place was free, which is written down but switched off.
    if(booked&&open){
      out.schedules.push({id:'legacy-booking-'+r.number,name:'이전 예약 / #'+r.number+' '+line(r.title,80),job:'task',item_id:r.id,template:json({extra:{legacy:{booking:booked}}}),rule:json({at:new Date(eventAt('queue','')||now).toISOString()}),missed:'ask',enabled:0,created_by:'3.x',created_at:eventAt('queue','')||now,updated_at:now})
      note('booking','실행을 기다리던 예약. 꺼진 상태로 옮김 / '+[booked.label||booked.model,booked.worktree].filter(Boolean).join(' / '),r)
    }
  }

  // Questions of the owner, and those that waited in the review box.
  const used=new Set(),known=new Set(),keys=new Set()
  for(const x of [...state.items.filter(x=>x.type==='ask'),...(state.leadReviews||[])]){
    if(known.has(x.id))continue
    known.add(x.id)
    const r=byId.get(x.taskId),by=ai(x.chat),lead=(state.leadReviews||[]).includes(x),answers=(r?.events||[]).filter(e=>e.kind==='answer'&&!used.has(e))
    const status=lead?x.resolution?'answered':'open':!x.closed?'open':x.decision==='answer'?'answered':'withdrawn'
    let answer=null,when=null
    if(status==='answered'&&lead){answer=x.resolution.note;when=x.resolution.at}
    else if(status==='answered'){
      const own=r?.approvedChoice?.question===x.id?r.approvedChoice.answer:undefined
      const e=answers.find(e=>own!==undefined?e.detail===own:x.choices?.some(c=>e.detail.startsWith(c)))||(answers.length===1?answers[0]:undefined)
      if(e){used.add(e);answer=e.detail;when=e.at}
      else{answer=own??'';note('answer','답변의 내용을 특정하지 못함. 작업 이력에서 확인: '+x.title,r)}
    }
    const pending=state.outbox?.[x.id]
    if(status==='open'&&pending?.answer)note('sending','전달이 확인되지 않은 답변이 있음: '+x.title+' / '+pending.answer,r)
    const asked=r?.events.find(e=>e.kind==='ask'&&e.detail===(x.body||x.title))?.at||x.resolution?.at||now
    const choice=answer&&(x.choices||[]).findIndex(c=>answer.startsWith(c))+1||null,key=status==='open'&&x.key&&!keys.has(x.key)?x.key:null
    if(key)keys.add(key)
    const id='legacy-question-'+x.id
    add('questions',{id,kind:lead&&/^(target|retry|stop|idle|blocked|canceled|note)\.todo-/.test(x.key||'')?'problem':'question',item_id:r?.id??null,title:line(x.title,200)||'질문',body:x.body||'',choices:json(x.choices||[]),recommend:x.recommend||null,why:x.why||'',
      required:+(status==='open'&&!!r&&!closed(r)),priority:{blocked:1,review:-1}[x.priority]||0,status,choice,answer,asked_by:by,answered_by:status!=='answered'?null:lead?ai(x.resolution.by):'user',answered_at:when,key},asked)
    events.push({sort:asked,at:asked,item_id:r?.id??null,actor:by,kind:'legacy.question',text:x.title||'',data:json({question:x,...(pending?.pending?{outbox:pending}:{})})})
    for(const ref of x.images||[])attach({question_id:id,...(r?{item_id:r.id}:{})},ref,{title:x.title,at:asked,by,task:r})
    // Saying yes to a second check was an approval of that very check.
    if(r&&!lead&&status==='answered'&&(x.retry||x.key?.startsWith('retry.'+r.id))&&(!x.choices?.length||choice===1))approval('recheck-'+x.id,r.id,'action','재검사',line(r.title,500),joined(x.title,x.body,x.choices?.join('\n')),'3.x에서 받은 재검사 승인',asked,{decided_by:'user',decided_at:when,note:answer||null})
  }

  // Other notes that chats left, and chats that ended without a task of their own.
  const taskOf=new Map()
  for(const r of tasks)for(const l of r.links)if(l.kind==='worker')taskOf.set(l.ref,r)
  const reported=new Set(Object.values(state.inbox||{}).flatMap(x=>(x.sources||[]).map(s=>s.chat)))
  for(const x of state.items.filter(x=>x.type!=='ask')){
    const r=byId.get(x.taskId)||taskOf.get(x.chat),{title,body,images=[],...rest}=x
    const made=record('item-'+x.id,x.type==='done'?'result':'memo',r?.id,body||title,r?lastAt(r):now,{title,author:ai(x.chat),extra:{legacy:rest}})
    for(const ref of images)attach({record_id:made.id,...(r?{item_id:r.id}:{})},ref,{title,task:r,purpose:x.type==='done'?'result':'reference'})
  }
  for(const [chat,x] of Object.entries(state.done||{}))if(!reported.has(chat))record('chat-'+chat,'memo',taskOf.get(chat)?.id,joined(x.title,x.body),x.at||now,{title:'끝난 채팅 / '+line(x.title,150),author:ai(chat),extra:{legacy:{chat}}})

  // What the owner said, then what was decided from it.
  const words=new Map((raw.words||[]).map(w=>[w.id,record('word-'+w.id,'memo',null,w.text,w.at,{title:'오너 발언',author:'user',extra:{legacy:{id:w.id,ref:w.ref,chat:w.chat,before:w.before,state:w.state,asked:w.asked}}})]))
  const decisions=state.decisions?.list||[],replaced=new Set()
  for(const d of decisions){
    const r=byId.get(d.card),old=decisions.find(o=>o.id===d.replaces)
    if(d.replaces&&!old)note('decision',d.id+'이(가) 대체한 '+d.replaces+' 결정이 원본에 없음',r)
    if(d.card&&!r)note('decision',d.id+' 결정의 작업이 원본에 없음',undefined)
    if(old)replaced.add(old.id)
    const x=record('decision-'+d.id,'decision',r?.id,joined(d.text,d.quote&&'근거 문장: '+d.quote,d.gone?.length&&'없어져야 할 문장\n'+d.gone.join('\n'),d.state==='done'&&d.proof&&'확인한 곳: '+d.proof),d.at||now,{title:d.id,author:ai(d.by),replaces:old?'legacy-decision-'+old.id:null,extra:{legacy:d}})
    x.words=(d.from||[]).map(id=>words.get(id)).filter(Boolean)
    if(d.doc)attach({record_id:x.id},d.doc,{kind:'document',copy:false,at:x.at})
    if(d.commit)attach({record_id:x.id},d.commit,{kind:'commit',copy:false,at:x.at})
    if(d.state==='open')note('decision',d.id+' 아직 하지 않은 결정: '+line(d.text,80),r)
  }
  // Given up without another in its place. A record says so, or it would still read as in force.
  for(const d of decisions)if(['dropped','replaced'].includes(d.state)&&!replaced.has(d.id))
    record('dropped-'+d.id,'decision',byId.get(d.card)?.id,d.id+(d.state==='dropped'?' 결정을 거둠':' 결정이 다른 결정으로 바뀜')+(d.proof?': '+d.proof:''),now,{title:d.id+' 종료',author:'3.x',replaces:'legacy-decision-'+d.id})

  if(raw.doc){
    const x=record('handoff','memo',null,'이전할 때 읽은 인계 문서의 사본을 붙여 둡니다.',now,{title:'HANDOFF.md 원본',author:'migration'})
    attach({record_id:x.id},raw.doc,{title:'HANDOFF.md'})
    for(const u of raw.unread)note('section','해석하지 않은 구역 "'+u.heading+'" 항목 '+u.count+'개. 원본 사본에서 확인')
  }

  numbered.sort((a,b)=>a.at-b.at)
  for(const x of numbered)x.row.number=++number
  for(const {table,row} of numbered){
    if(row.words){const e=JSON.parse(row.extra);if(row.words.length)e.words=row.words.map(w=>w.number);row.extra=json(e);delete row.words}
    out[table].push(row)
  }
  for(const c of circles(out.links))note('circle','서로를 기다리는 선행 관계: '+c.map(id=>'#'+(byId.get(id)?.number??id)).join(' → '),byId.get(c[0]))
  events.sort((a,b)=>a.sort-b.sort)
  out.events=events.map(({sort,...e})=>e)
  const settings=convertSettings(raw,[...usedSlots],[...usedKinds])
  out.settings=settings.rows
  const lost={...state}
  for(const k of ['items','leadReviews','plan','queue','inbox','done','decisions'])delete lost[k]
  const {goals:_,parents:__,...restOfPlan}=plan,strays={plan:restOfPlan,queue:queue.filter(q=>!byId.has(q.id)),inbox:Object.fromEntries(Object.entries(state.inbox||{}).filter(([id])=>!byId.has(id)))}
  if(strays.queue.length)note('booking','작업이 원본에 없는 예약 '+strays.queue.length+'개. originals.json에 보존')
  Object.assign(lost,filled(strays))
  return {at:now,rows:out,sequence:number,review,settings,leftover:{state:lost,marks:raw.marks,guards:raw.guards},
    held:out.items.filter(x=>x.hold_reason?.startsWith(HELD)).map(x=>x.number)}
}
// Tasks that would wait for each other for ever, each circle once.
function circles(links){
  const next=new Map(),done=new Set(),found=[]
  for(const l of links)if(l.kind==='needs'){if(!next.has(l.from_id))next.set(l.from_id,[]);next.get(l.from_id).push(l.to_id)}
  for(const start of next.keys()){
    const path=[],on=new Set(),stack=[[start,0]]
    while(stack.length){
      const top=stack.at(-1),[id,i]=top
      if(!i){if(done.has(id)){stack.pop();continue}path.push(id);on.add(id)}
      const to=next.get(id)?.[i]
      if(to===undefined){stack.pop();path.pop();on.delete(id);done.add(id);continue}
      top[1]++
      if(on.has(to))found.push([...path.slice(path.indexOf(to)),to])
      else if(!done.has(to))stack.push([to,0])
    }
  }
  return found
}
