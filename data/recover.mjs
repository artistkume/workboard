import fs from 'node:fs'
import path from 'node:path'
import {refuse} from '../core/error.mjs'
import {add,edit,fields,link} from '../core/items.mjs'
import {addTags,attach,pathOf} from '../core/files.mjs'
import {addRecord} from '../core/records.mjs'
import {closed} from '../core/rules.mjs'
import {createBackup,live,onlyUser} from './backup.mjs'
import {bringFiles,sourceOf,stage} from './restore.mjs'

// asked is the approvals that were asked for. The field approvals is what the task requires.
const parts={tags:'태그',links:'관계',history:'실행과 이력',records:'기록',questions:'질문',asked:'승인 기록',files:'자료'}
const column={group:'group_id'},json=['approvals','extra']
const itemOf=(db,ref)=>db.get('SELECT * FROM items WHERE number=? OR id=?',Number(String(ref??'').replace('#',''))||0,String(ref??''))||refuse('not_in_backup','이 백업에 없는 작업입니다.',{item:ref??null})
const value=(db,name,v)=>name==='group'?v?db.value('SELECT number FROM items WHERE id=?',v)??null:null:json.includes(name)?JSON.parse(v):v
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)

// Everything that belongs to one task in a database.
function belongings(db,id){
  const own=(t,order='rowid')=>db.all(`SELECT * FROM ${t} WHERE item_id=? ORDER BY ${order}`,id)
  return {tags:db.all('SELECT t.name FROM item_tags x JOIN tags t ON t.id=x.tag_id WHERE x.item_id=? ORDER BY t.name',id),
    links:db.all('SELECT from_id,to_id,kind FROM links WHERE from_id=? OR to_id=?',id,id),
    runs:own('runs'),events:own('events','id'),records:own('records','at,number'),questions:own('questions'),approvals:own('approvals'),
    files:db.all('SELECT * FROM attachments WHERE item_id=?1 OR record_id IN (SELECT id FROM records WHERE item_id=?1) OR question_id IN (SELECT id FROM questions WHERE item_id=?1) OR approval_id IN (SELECT id FROM approvals WHERE item_id=?1)',id)}
}
// The number an event has may differ after it was recovered once, so it is told by what it says.
const mark={tags:r=>r.name.toLowerCase(),links:r=>r.from_id+r.to_id+r.kind,events:r=>JSON.stringify([r.at,r.kind,r.actor,r.text,r.data])}
function absent(b,old,was){
  const then=belongings(old,was.id),now=belongings(b.db,was.id),left={}
  for(const k in then){const have=new Set(now[k].map(mark[k]||(r=>r.id)));left[k]=then[k].filter(r=>!have.has((mark[k]||(x=>x.id))(r)))}
  left.lost=now.files.filter(a=>a.stored&&!a.removed_at&&!fs.existsSync(pathOf(b,a)))
  return left
}
function difference(b,old,was){
  const now=b.db.get('SELECT * FROM items WHERE id=?',was.id),left=absent(b,old,was),head={number:was.number,title:was.title,type:was.type}
  const count={tags:left.tags.length,links:left.links.length,history:left.runs.length+left.events.length,records:left.records.length,questions:left.questions.length,asked:left.approvals.length,files:left.files.length+left.lost.length}
  const missing=Object.keys(parts).filter(k=>count[k]).map(k=>({part:k,label:parts[k],count:count[k]}))
  if(!now)return {status:'missing',...head,item:{status:was.status,body:was.body,criteria:was.criteria,summary:was.summary},missing}
  const changed=Object.keys(fields).map(k=>[k,column[k]||k]).filter(([,c])=>now[c]!==was[c]).map(([k,c])=>({field:k,current:value(b.db,k,now[c]),backup:value(old,k,was[c])})).filter(f=>!same(f.current,f.backup))
  // Shown so that both can be compared. The state of the work is changed by working on it.
  const state=['status','summary','hold_reason'].filter(k=>now[k]!==was[k]).map(k=>({field:k,current:now[k],backup:was[k]}))
  return {status:changed.length||missing.length?'different':'same',...head,fields:changed,state,missing}
}
function sameProject(board,x){
  const db=live(board)||refuse('no_board','아직 이 프로젝트에 기록이 없습니다. 전체 복원을 쓰세요.')
  if(x.manifest?.project!==db.project())refuse('other_project','다른 프로젝트의 백업입니다. backup.bring으로 가져오세요.')
}
const readable=x=>x.check.state==='broken'?refuse('broken_backup','읽을 수 없는 백업입니다.',{problems:x.check.problems}):x
export async function compare(board,{id,file,item},actor){
  const x=readable(sourceOf(board,{id,file}))
  sameProject(board,x)
  return stage(x,old=>({backup:x.id,...board.read(actor,b=>difference(b,old,itemOf(old,item)))}))
}

const has=(b,t,id)=>!!b.db.get(`SELECT 1 x FROM ${t} WHERE id=?`,id)
// Keeps the number it had unless something else has it now.
function numberFor(b,n){
  if(['items','records','questions','approvals'].some(t=>b.db.get(`SELECT 1 x FROM ${t} WHERE number=?`,n)))return b.db.number()
  b.db.run("UPDATE meta SET value=max(CAST(value AS INTEGER),?) WHERE key='sequence'",n)
  return n
}
const refs={run_id:'runs',record_id:'records',question_id:'questions',approval_id:'approvals',replaces:'records',group_id:'items'}
const point=(b,r)=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v&&refs[k]&&!has(b,refs[k],v)?null:v]))
// Adds the rows that are gone, under the ids they had. Rows that are there are never touched.
function putBack(b,left,want,id){
  const skipped=[],over=!!b.db.value('SELECT finished_at FROM items WHERE id=?',id)
  if(want('history')||want('records'))for(const r of left.runs){
    // Written down as over. It must not look like somebody still works on this.
    b.db.insert('runs',r.ended_at?r:{...r,status:'ended',ended_at:b.now,outcome:'lost',slot:null})
  }
  if(want('history'))for(const {id:n,...r} of left.events){
    const free=!b.db.get('SELECT 1 x FROM events WHERE id=?',n)
    b.db.insert('events',{...(free?{id:n}:{}),...point(b,r),key:r.key&&b.db.get('SELECT 1 x FROM events WHERE key=?',r.key)?null:r.key})
  }
  if(want('records'))for(const r of left.records)b.db.insert('records',{...point(b,r),number:numberFor(b,r.number),key:r.key&&b.db.get('SELECT 1 x FROM records WHERE key=?',r.key)?null:r.key})
  if(want('questions'))for(const r of left.questions)b.db.insert('questions',{...r,number:numberFor(b,r.number),key:r.key&&b.db.get("SELECT 1 x FROM questions WHERE key=? AND status='open'",r.key)?null:r.key})
  // An approval comes back as what was once decided, never as a permission.
  if(want('asked'))for(const r of left.approvals)b.db.insert('approvals',{...r,number:numberFor(b,r.number),status:r.status==='rejected'||r.used_at||r.status==='approved'&&r.point!=='action'&&over?r.status:'replaced'})
  if(want('files'))for(const r of left.files){
    const row=point(b,r)
    b.db.insert('attachments',{...row,item_id:row.item_id||(row.record_id||row.question_id||row.approval_id?null:id)})
  }
  if(want('tags')&&left.tags.length)addTags(b,id,left.tags.map(t=>t.name))
  if(want('links'))for(const l of left.links){
    if(!has(b,'items',l.from_id)||!has(b,'items',l.to_id)){skipped.push('상대 작업이 없는 관계');continue}
    try{link(b,{item:l.from_id,to:l.to_id,kind:l.kind})}catch(err){if(err.code!=='circle')throw err;skipped.push(err.message)}
  }
  return skipped
}
export async function recover(board,{id,file,item,take},actor){
  onlyUser(actor,'백업에서 복구하는 일은')
  const x=readable(sourceOf(board,{id,file}))
  sameProject(board,x)
  return stage(x,async old=>{
    const was=itemOf(old,item),seen=board.read(actor,b=>({...difference(b,old,was),lost:absent(b,old,was)}))
    const {lost,...diff}=seen,gone=diff.status==='missing',back={backup:x.id,number:was.number}
    if(diff.status==='same')return {...back,status:'same'}
    if(!gone&&!take?.length)return {...diff,...back,status:'conflict',message:'지금 값과 백업의 값이 다릅니다. 되돌릴 항목을 take에 적으세요. 적지 않은 항목은 지금 값을 유지합니다.'}
    if(!gone)for(const k of take)if(!parts[k]&&!fields[k])refuse('bad_field','되돌릴 수 없는 항목입니다: '+k,{field:k,allowed:[...diff.fields.map(f=>f.field),...diff.missing.map(m=>m.part)]})
    const want=k=>gone||take.includes(k)
    const missing=want('files')?await bringFiles(x,[...lost.files,...lost.lost],board.place.attachments):[]
    return board.tx(actor,b=>{
      const left=absent(b,old,was),here=has(b,'items',was.id)
      if(here===gone)refuse('changed','그사이 작업이 바뀌었습니다. 다시 비교하세요.')
      let open=false
      if(gone){
        const row=point(b,was)
        open=was.type==='task'&&!closed(was)
        // It waits for the person. Coming back must not start it.
        const why='백업에서 복구함. 실제 진행 상황을 확인하고 재개하세요'
        if(row.source_key&&b.db.get('SELECT 1 x FROM items WHERE source=? AND source_key=?',row.source,row.source_key))Object.assign(row,{source:null,source_key:null})
        b.db.insert('items',{...row,number:numberFor(b,was.number),request:null,requested_at:null,updated_at:b.now,version:was.version+1,...(open?{status:'held',hold_reason:why,resume_on:'manual',resume_at:null}:{})})
      }
      const skipped=putBack(b,left,want,was.id)
      if(open)b.event('status',was.id,'백업에서 복구함',{from:was.status,to:'held',on:'manual'})
      const set={}
      if(!gone)for(const k of take)if(fields[k])set[k]=value(old,k,was[column[k]||k])
      if(Object.keys(set).length)edit(b,{item:was.id,set})
      const taken=gone?Object.keys(parts).filter(k=>diff.missing.some(m=>m.part===k)):take
      b.event('recovered',was.id,taken.join(', '),{backup:x.id,taken,whole:gone})
      return {status:'recovered',...back,number:b.db.value('SELECT number FROM items WHERE id=?',was.id),taken,skipped,missing}
    })
  })
}

// Tasks of another project become new tasks here. What was approved or run over there stays
// there, and nothing that arrives is dispatched by itself.
export async function bring(board,{file,items},actor){
  onlyUser(actor,'다른 프로젝트의 작업을 가져오는 일은')
  const x=readable(sourceOf(board,{file})),db=live(board)
  if(db&&x.manifest.project===db.project())refuse('same_project','이 프로젝트의 백업입니다. backup.recover로 복구하세요.')
  return stage(x,async old=>{
    if(!items?.length)return {status:'choose',project:x.manifest.project_name,total:old.value('SELECT count(*) FROM items'),items:old.all('SELECT i.number,i.type,i.title,i.status,g.number group_number FROM items i LEFT JOIN items g ON g.id=i.group_id ORDER BY i.number DESC LIMIT 500')}
    const chosen=new Map()
    for(const ref of items){
      const r=itemOf(old,ref)
      chosen.set(r.id,r)
      // A group brings its tasks.
      if(r.type==='group')for(const t of old.all('SELECT * FROM items WHERE group_id=?',r.id))chosen.set(t.id,t)
    }
    const rows=[...chosen.values()].sort((a,b)=>(a.type==='task')-(b.type==='task')||a.number-b.number),has=new Map(rows.map(r=>[r.id,belongings(old,r.id)]))
    const before=db&&db.revision()?await createBackup(board,{kind:'before',name:'가져오기 전'},actor):undefined
    const missing=await bringFiles(x,[...has.values()].flatMap(o=>o.files.filter(f=>!f.removed_at)),board.place.attachments)
    return board.tx(actor,b=>{
      const made=new Map(),result=[]
      for(const r of rows){
        const set=Object.fromEntries(Object.keys(fields).filter(k=>k!=='group'&&k!=='mode'&&r[k]!==null&&(k!=='completion'||r.type==='group')&&(r.type==='task'||!['role','effort','escalate','needs_screen'].includes(k))).map(k=>[k,json.includes(k)?JSON.parse(r[k]):r[k]]))
        const from={project:x.manifest.project_name,project_id:x.manifest.project,number:r.number,status:r.status,mode:r.mode}
        const n=add(b,{...set,type:r.type,...(r.type==='task'?{mode:'manual'}:{}),...(made.has(r.group_id)?{group:made.get(r.group_id).id}:{}),extra:{...set.extra,imported:from},tags:has.get(r.id).tags.map(t=>t.name),key:'bring:'+x.manifest.project+':'+r.id})
        if(n.status==='already'){result.push({from:r.number,number:n.number,status:'already'});continue}
        made.set(r.id,{...n,row:r})
        b.event('imported',n.id,from.project+' #'+r.number,{...from,backup:x.id})
        result.push({from:r.number,number:n.number,status:'added'})
      }
      for(const [id,n] of made){
        const own=has.get(id),records=new Map()
        for(const l of own.links)if(l.from_id===id&&made.has(l.to_id))link(b,{item:n.id,to:made.get(l.to_id).id,kind:l.kind})
        for(const r of own.records)records.set(r.id,addRecord(b,{type:r.type,item:n.id,title:r.title,body:r.body,...(records.has(r.replaces)?{replaces:records.get(r.replaces)}:{}),extra:{...JSON.parse(r.extra),imported:{author:r.author,at:r.at,number:r.number}}}).id)
        for(const f of own.files)if(!f.removed_at){
          const local=!f.stored&&!['link','commit'].includes(f.kind)
          attach(b,{item:n.id,...(records.has(f.record_id)?{record:records.get(f.record_id)}:{}),kind:f.kind,purpose:f.purpose,title:f.title,location:local&&x.manifest.root?path.resolve(x.manifest.root,f.location):f.location,repo:f.repo,stored:f.stored,hash:f.hash,size:f.size})
        }
      }
      finishBrought(b,made)
      return {status:'saved',items:result,missing,before:before?.id??null}
    })
  })
}
// Finished work arrives finished. It is written down directly: nothing was completed here, so no
// completion is approved or asked for.
function finishBrought(b,made){
  const put=(n,row,to)=>{b.db.update('items',n.id,{...row,status:to,updated_at:b.now});b.event('status',n.id,'가져온 상태',{from:'waiting',to})}
  for(const n of made.values()){
    const r=n.row,busy=r.type==='group'&&[...made.values()].some(t=>t.row.group_id===r.id&&t.row.status==='done')
    if(closed(r))put(n,{summary:r.summary,started_at:r.started_at,finished_at:r.finished_at},r.status)
    else if(busy)put(n,{started_at:r.started_at||b.now},'active')
  }
}
