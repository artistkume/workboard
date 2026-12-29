import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {person} from '../core/board.mjs'
import {refuse} from '../core/error.mjs'
import {pathOf} from '../core/files.mjs'
import {clean,find} from '../core/items.mjs'
import {list} from '../core/query.mjs'
import {pathFrom} from './backup.mjs'
import {writeFile} from '../core/place.mjs'
import {linkKinds,recordTypes,statusNames} from '../core/schema.mjs'

// Writes what is recorded in a form other tools read. docs/export-format.md explains it. This is
// for using the data elsewhere. A backup is what brings a project back.
const iso=v=>v==null?null:new Date(v).toISOString()
const times=['at','created_at','updated_at','started_at','finished_at','ended_at','due_at','resume_at','acked_at','asked_at','answered_at','requested_at','decided_at','used_at']
const dated=r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,times.includes(k)?iso(v):v]))
const parsed=(r,...keys)=>({...r,...Object.fromEntries(keys.map(k=>[k,JSON.parse(r[k])]))})

function chosen(b,items,filter){
  if(items?.length){
    const ids=new Map()
    for(const ref of items){
      const r=find(b,ref)
      ids.set(r.id,r.number)
      // A group stands for its tasks too.
      if(r.type==='group')for(const t of b.db.all('SELECT id,number FROM items WHERE group_id=?',r.id))ids.set(t.id,t.number)
    }
    return [...ids].sort((a,z)=>a[1]-z[1]).map(x=>x[0])
  }
  const {limit,offset,sort,...f}=filter||{},ids=[]
  for(let at=0;;at+=500){
    const part=list(b,{...f,sort:'number',limit:500,offset:at,count:false,waits:false}).items
    ids.push(...part.map(x=>x.id))
    if(part.length<500)return ids
  }
}
function whole(b,id,{history,records}){
  const {group_id,ack,needs_screen,request,requested_at,...r}=b.db.get('SELECT * FROM items WHERE id=?',id),all=(q,n=1)=>b.db.all(q,...Array(n).fill(id)).map(dated)
  return {...dated(parsed(r,'approvals','extra')),needs_screen:!!needs_screen,ack:!!ack,group:group_id?b.db.value('SELECT number FROM items WHERE id=?',group_id):null,
    tags:b.db.all('SELECT t.name FROM item_tags x JOIN tags t ON t.id=x.tag_id WHERE x.item_id=? ORDER BY t.name',id).map(t=>t.name),
    links:all('SELECT l.kind,i.number,i.title,i.status FROM links l JOIN items i ON i.id=l.to_id WHERE l.from_id=? ORDER BY l.kind,i.number'),
    files:b.db.all('SELECT * FROM attachments WHERE item_id=? AND removed_at IS NULL ORDER BY at',id).map(a=>fileRow(b,a)),
    ...(records?{records:all(`${recordSql} WHERE r.item_id=? OR EXISTS(SELECT 1 FROM record_items x WHERE x.record_id=r.id AND x.item_id=?) ORDER BY r.at,r.number`,2).map(x=>parsed(x,'extra')),
      questions:all('SELECT number,kind,title,body,choices,recommend,why,required,status,choice,answer,asked_by,asked_at,answered_by,answered_at FROM questions WHERE item_id=? ORDER BY number').map(x=>({...parsed(x,'choices'),required:!!x.required})),
      approval_requests:all('SELECT number,point,action,target,content,why,status,requested_by,requested_at,decided_by,decided_at,note,used_at,used_by,result FROM approvals WHERE item_id=? ORDER BY number')}:{}),
    ...(history?{runs:all('SELECT executor,session,model,effort,role,origin,reason,status,outcome,started_at,ended_at FROM runs WHERE item_id=? ORDER BY started_at'),
      history:all('SELECT id,at,actor,kind,text,data FROM events WHERE item_id=? ORDER BY id').map(x=>parsed(x,'data'))}:{})}
}
const recordSql='SELECT r.number,r.type,r.title,r.body,r.author,r.at,p.number replaces,r.extra FROM records r LEFT JOIN records p ON p.id=r.replaces'
const fileRow=(b,a)=>({title:a.title,kind:a.kind,purpose:a.purpose,location:a.location,repo:a.repo,at:iso(a.at),kept:a.stored?path.basename(a.stored):null,size:a.size,...(a.stored&&!fs.existsSync(pathOf(b,a))?{missing:true}:{})})

// A cell that begins like a formula would run in a spreadsheet, so it gets a quote in front.
const cell=v=>{
  const s=v==null?'':typeof v==='string'?/^[=+\-@\t\r]/.test(v)?"'"+v:v:Array.isArray(v)||typeof v==='object'?JSON.stringify(v):String(v)
  return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s
}
const csv=(head,rows)=>'\uFEFF'+[head,...rows.map(r=>head.map(k=>r[k]))].map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n'
function sheets(items,{history,records}){
  const of=(key,extra=()=>({}))=>items.flatMap(i=>(i[key]||[]).map(x=>({item:i.number,...x,...extra(x)})))
  const put={items:csv(['number','type','title','status','status_name','priority','category','group','role','mode','tags','needs','related','follows','body','criteria','summary','hold_reason','due_at','created_by','created_at','started_at','finished_at','updated_at','files'],
    items.map(i=>({...i,status_name:statusNames[i.status],tags:i.tags.join('; '),...Object.fromEntries(Object.keys(linkKinds).map(k=>[k,i.links.filter(l=>l.kind===k).map(l=>l.number).join('; ')])),files:i.files.map(f=>f.title||f.location).join('; ')})))}
  if(records){
    // A record that belongs to several tasks is one row for each of them.
    put.records=csv(['item','number','type','title','body','author','at','replaces'],of('records'))
    put.questions=csv(['item','number','kind','title','body','choices','status','answer','asked_by','asked_at','answered_by','answered_at'],of('questions',q=>({answer:[q.choices[q.choice-1],q.answer].filter(Boolean).join(' / ')})))
    put.approvals=csv(['item','number','point','action','target','content','status','requested_by','requested_at','decided_by','decided_at','note','used_at','result'],of('approval_requests'))
  }
  if(history)put.history=csv(['item','id','at','actor','kind','text','data'],of('history'))
  return put
}
const day=v=>v?new Date(v).toLocaleString('sv-SE').slice(0,16):''
const said=t=>String(t).trim()
function markdown(data,copied){
  const out=['# '+data.project.name+' 작업 기록','','내보낸 시각: '+day(data.exported_at)+', '+data.items.length+'건','']
  const put=(...l)=>out.push(...l,''),listed=(title,rows)=>rows.length&&put('### '+title,'',...rows.map(r=>'- '+r))
  const record=r=>put('#### '+day(r.at)+' '+recordTypes[r.type]+(r.title?': '+r.title:'')+' (기록 '+r.number+')','',said(r.body),'',[r.author,r.replaces&&'기록 '+r.replaces+'을(를) 대신함'].filter(Boolean).join(', '))
  for(const i of data.items){
    put('## #'+i.number+' '+i.title)
    put([i.type==='group'?'과제':'작업',statusNames[i.status],i.category,i.role&&'역할 '+i.role,i.group&&'과제 #'+i.group,'등록 '+day(i.created_at),i.due_at&&'기한 '+day(i.due_at),i.finished_at&&'종료 '+day(i.finished_at),i.tags.length&&'태그 '+i.tags.join(', ')].filter(Boolean).join(' | '))
    if(i.hold_reason)put('보류 사유: '+i.hold_reason)
    if(i.body)put('### 내용','',said(i.body))
    if(i.criteria)put('### 완료 기준','',said(i.criteria))
    if(i.summary)put('### 결과','',said(i.summary))
    listed('관계',i.links.map(l=>linkKinds[l.kind]+' #'+l.number+' '+l.title+' ('+statusNames[l.status]+')'))
    listed('자료',i.files.map(f=>(f.title||f.location)+(f.title?' - '+f.location:'')+(copied&&f.kept&&!f.missing?' ('+copied+'/'+f.kept+')':f.missing?' (보관 파일 없음)':'')))
    if(i.records?.length){put('### 기록');i.records.forEach(record)}
    listed('질문',(i.questions||[]).map(q=>q.title+(q.status==='answered'?' → '+[q.choices[q.choice-1],q.answer].filter(Boolean).join(' / '):q.status==='open'?' (답을 기다림)':' (거둠)')))
    listed('승인',(i.approval_requests||[]).map(a=>[{start:'착수',complete:'완료',action:a.action}[a.point],a.target,{pending:'기다림',held:'보류',approved:'승인',rejected:'반려',replaced:'무효'}[a.status],a.decided_by,day(a.decided_at),a.note].filter(Boolean).join(', ')))
    listed('이력',(i.history||[]).map(e=>[day(e.at),e.actor,e.kind==='status'?(statusNames[e.data.from]||'')+' → '+(statusNames[e.data.to]||''):e.kind,e.text.replace(/\s+/g,' ')].filter(Boolean).join(' ')))
  }
  if(data.records?.length){put('## 프로젝트 기록');data.records.forEach(record)}
  return out.join('\n').replace(/\n{3,}/g,'\n\n').trim()+'\n'
}

export async function exportData(board,{format='json',to,items,filter,history=true,records=true,files=false}={},actor=person()){
  if(!['json','csv','markdown'].includes(format))refuse('bad_value','format은 json, csv, markdown 중 하나입니다.')
  if(filter&&(typeof filter!=='object'||Array.isArray(filter)))refuse('bad_value','filter는 list와 같은 조건의 JSON 객체입니다.')
  if(files&&!to)refuse('bad_value','첨부 파일을 함께 내보내려면 폴더를 to에 적어 주세요.')
  if(!board.open())refuse('no_board','아직 이 프로젝트에 기록이 없습니다.')
  const all=!items?.length&&!Object.keys(filter||{}).length
  const {data,kept}=board.read(actor,b=>{
    const rows=chosen(b,items,filter).map(id=>whole(b,id,{history,records}))
    const data={format:'rkard-workboard-export',version:1,exported_at:iso(Date.now()),project:{id:b.db.project(),name:board.place.name},selection:all?'all':items?.length?{items}:{filter},items:rows,
      ...(all&&records?{records:b.db.all(recordSql+' WHERE r.item_id IS NULL ORDER BY r.at,r.number').map(r=>parsed(dated(r),'extra'))}:{})}
    return {data,kept:[...new Set(rows.flatMap(i=>i.files).filter(f=>f.kept).map(f=>f.kept))]}
  })
  const name=board.place.name.replace(/[^\p{L}\p{N}_-]+/gu,'-')+'-'+data.exported_at.slice(0,19).replace(/[-:]/g,'').replace('T','-')+'-'+randomUUID().slice(0,4),folder=files&&kept.length?name+'-files':''
  const parts=format==='json'?{'.json':JSON.stringify(data,null,2)+'\n'}:format==='markdown'?{'.md':markdown(data,folder)}:Object.fromEntries(Object.entries(sheets(data.items,{history,records})).map(([k,v])=>[(k==='items'?'':'-'+k)+'.csv',v]))
  const count={format,items:data.items.length}
  if(!to)return {status:'made',...count,parts:Object.entries(parts).map(([k,text])=>({name:name+k,text}))}
  const out=pathFrom(board,clean(to,1000,'내보낼 폴더 to',{line:true,empty:false})),made=[],missing=[]
  try{
    if(fs.existsSync(out)&&!fs.statSync(out).isDirectory())refuse('bad_value','to에는 폴더를 적어 주세요.',{to:out})
    if(folder){
      fs.mkdirSync(path.join(out,folder),{recursive:true})
      for(const f of kept)try{await fs.promises.copyFile(path.join(board.place.attachments,f),path.join(out,folder,f),fs.constants.COPYFILE_EXCL)}catch(err){if(err.code!=='ENOENT')throw err;missing.push(f)}
    }
    for(const [k,text] of Object.entries(parts)){const file=path.join(out,name+k);writeFile(file,text);made.push(file)}
  }catch(err){
    // Half of an export is worse than none.
    for(const f of made)fs.rmSync(f,{force:true})
    if(folder)fs.rmSync(path.join(out,folder),{recursive:true,force:true})
    if(err.details)throw err
    refuse('export_failed','내보내지 못했습니다. '+err.message,{to:out})
  }
  return {status:'saved',...count,files:made,...(folder?{attachments:path.join(out,folder)}:{}),missing}
}
