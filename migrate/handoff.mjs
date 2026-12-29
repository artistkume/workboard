import {createHash} from 'node:crypto'
import {plainNames} from './source.mjs'

// Reads the lists of a HANDOFF.md. The id of a line without a mark is the hash that 3.x stored,
// so a line finds the record it already has.
const headings=[[/^(다음 작업|할 일|Next|Tasks)\s*$/,'todo'],[/^(진행 중|In progress)\s*$/,'active'],[/^(완료|완료한 작업|끝|Done)\s*$/,'done'],
  [/^(대기|보류|Waiting|On hold)\s*$/,'wait'],[/^(사용자 결정 대기|오너 결정 대기|플레이 확인 대기|Owner review|Decisions)/,'owner']]
const states={'막힘':'blocked','답변 대기':'needs_you','결과 대기':'paused','대기':'waiting'}
export function parse(doc,{config,profile={}}){
  const slots=config?.slots?.map(s=>s.name)||plainNames
  const resources=[...(config?.slots||[]).flatMap(s=>s.resources||[]),...(profile.resources||[]).map(r=>r.name)]
  const holds=[{heading:'오너가 PC를 비울 때 할 일',wait:'오너가 PC를 비운 뒤'},...(profile.holds||[])]
  const todos=[],unread=[],seen=new Set()
  for(const part of doc.replaceAll('\r\n','\n').split(/^## /m).slice(1)){
    const heading=part.split('\n')[0].trim(),hold=holds.find(h=>h.heading===heading)?.wait
    const section=hold?'wait':headings.find(([re])=>re.test(heading))?.[1]||(profile.decisions||[]).some(d=>heading.startsWith(d))&&'owner'
    const lines=part.split(/^- /m).slice(1)
    if(!section){if(lines.length)unread.push({heading,count:lines.length});continue}
    for(const raw of lines){
      const mark=/<!--\s*wb:([a-f0-9]{32})\s*-->/.exec(raw)?.[1],state=/ \[상태 (대기|막힘|답변 대기|결과 대기)\](?= <!-- wb:)/.exec(raw)?.[1]
      const original=raw.replace(/ \[상태 (?:대기|막힘|답변 대기|결과 대기)\](?= <!-- wb:[a-f0-9]{32} -->)/,'').replace(/ ?<!--\s*wb:[a-f0-9]{32}\s*-->/,'').trim()
      const t={section,resources:[],wait:hold||''}
      let rest=original
      for(let m;(m=/^\[([^\]]+)\](?!\()\s*/.exec(rest));rest=rest.slice(m[0].length)){
        if(slots.includes(m[1]))t.slot=m[1]
        else if(/^(대기|wait) /i.test(m[1]))t.wait=m[1].slice(m[1].indexOf(' ')+1)
        else if(resources.includes(m[1])||/^@./.test(m[1]))t.resources.push(m[1].replace(/^@/,''))
        else break
      }
      const plain=rest.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|`/g,'').trim()
      if(!plain||plain==='없음')continue
      const sourceId='todo-'+createHash('sha256').update(original).digest('hex')
      let id=mark?'todo-'+mark:sourceId.slice(0,37)
      for(let n=2;seen.has(id);n++)id='todo-'+createHash('sha256').update(original+n).digest('hex').slice(0,32)
      seen.add(id)
      todos.push({...t,id,sourceId,fixed:!!mark,state:states[state],title:plain.split(/\. |。/)[0].replace(/\s+/g,' '),body:rest,
        worker:section==='active'&&/(?:Orca|세션)\s+([a-f0-9-]{36})/i.exec(plain)?.[1]||''})
    }
  }
  return {todos,unread}
}
// The records with the document on top: what it lists, where it lists it, and what left it.
export function merge(raw){
  if(!raw.todos)return raw.tasks
  const tasks=raw.tasks.map(r=>({...r})),one=list=>list.length===1?list[0]:undefined
  let number=tasks.reduce((n,r)=>Math.max(n,r.number),0)
  for(const t of raw.todos){
    const free=tasks.filter(r=>!r.inDoc)
    const found=free.find(r=>r.id===t.id)||one(free.filter(r=>r.sourceId===t.sourceId))||one(free.filter(r=>r.listed&&r.title===t.title&&(r.slot===t.slot||!t.slot)))
    const slot=t.section==='owner'?'오너 확인':t.slot
    if(found){
      Object.assign(found,{inDoc:true,title:t.title,wait:t.wait,...(slot?{slot}:{}),...(found.definition?{}:{definition:{body:t.body,resources:t.resources}})})
      if(t.section==='active')found.inProgress=true
      if(t.section==='done'&&!['done','canceled'].includes(found.status))Object.assign(found,{status:'done',doneInDoc:true})
      continue
    }
    tasks.push({id:t.id,number:++number,version:1,title:t.title,...(slot?{slot}:{}),wait:t.section==='wait'?t.wait||'대기 구역에 있던 작업':t.wait,
      status:t.section==='done'?'done':t.section==='active'?'working':t.state||'planned',definition:{body:t.body,resources:t.resources},
      links:t.worker?[{kind:'worker',ref:t.worker}]:[],events:[],depends:[],listed:true,inDoc:true,fromDoc:true})
  }
  for(const r of tasks)if(!r.inDoc&&!['done','canceled'].includes(r.status)&&!r.automatic&&(r.listed||r.sourceId))r.removed=true
  return tasks
}
