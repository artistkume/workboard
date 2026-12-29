import fs from 'node:fs'
import path from 'node:path'
import {execFile} from 'node:child_process'
import {createRequire} from 'node:module'
import {DatabaseSync} from 'node:sqlite'
import {samePath} from '../../core/place.mjs'

// Everything the workboard asks of Orca. No other file knows its commands or its records.
const resources=()=>path.join(process.env.LOCALAPPDATA||'','Programs/orca/resources')
const cli=()=>process.env.ORCA_CLI_COMMAND||(process.platform==='win32'?path.join(resources(),'bin/orca.exe'):'orca')
export const isSession=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(x)

function run(args,timeout=20000){
  return new Promise(done=>execFile(cli(),[...args,...(args[0]==='account'?[]:['--environment','local']),'--json'],
    {windowsHide:true,timeout,maxBuffer:16<<20,encoding:'utf8'},(err,out)=>{
      try{done(JSON.parse(out))}catch{done({ok:false,missing:err?.code==='ENOENT'})}
    }))
}
// Asks the Orca that is open through its own client, so that a look starts no program.
let made
function client(){
  if(!made){
    const {RuntimeClient}=createRequire(import.meta.url)(path.join(resources(),'app.asar.unpacked/out/cli/runtime/client.js'))
    made=new RuntimeClient(undefined,9000,null,null)
  }
  return made
}
async function ask(method,params,...args){
  let c
  try{c=client()}catch{return run(args)}
  try{return await c.call(method,params)}catch(err){return {ok:false,error:{code:err?.code,message:err?.message,data:err?.data}}}
}

// Orca marks what a person typed and which turn a usage limit stopped. Only those two facts and
// how the last turn ended are read, for a session the board opened. What was said is never read.
const record=()=>path.join(process.env.ORCA_USER_DATA_PATH||path.join(process.env.APPDATA||'','orca'),'agent-session-domain.db')
export function facts(session,file=record()){
  if(!fs.existsSync(file))return {}
  let sql
  try{
    sql=new DatabaseSync(file,{readOnly:true})
    sql.exec('PRAGMA busy_timeout=300')
    const asked=sql.prepare("SELECT sequence,json_extract(payload_json,'$.body.typedBy.by') who FROM journal_items WHERE session_id=? AND prompt=1 AND kind='message' AND message_role='user' ORDER BY sequence").all(session)
    if(!asked.length)return {}
    const turn=sql.prepare("SELECT sequence,json_extract(payload_json,'$.body.state') state,json_extract(payload_json,'$.body.outcome') outcome FROM journal_items WHERE session_id=? AND kind='turn' ORDER BY sequence DESC LIMIT 1").get(session)
    const limit=sql.prepare("SELECT 1 x FROM journal_items WHERE session_id=? AND kind='status' AND sequence>? AND json_extract(payload_json,'$.body.failure.kind')='usageLimitReached' LIMIT 1").get(session,asked.at(-1).sequence)
    return {person:asked.some(x=>['host','device'].includes(x.who)),outcome:turn&&turn.sequence>asked.at(-1).sequence?turn.outcome:undefined,limited:!!limit&&turn?.outcome!=='success'}
  }catch{return {}}finally{sql?.close()}
}
// One session, asked for by its id. gone is only said when Orca knows no such session or shows it
// nowhere. Anything unclear is unknown and changes nothing. A chat of the person is not one the
// board opened (own), and nothing more is read of it.
export async function look(session,{own=true}={}){
  const r=await ask('agent.show',{id:session},'agent','show',session)
  if(!r?.ok)return {state:r?.error?.code==='agent_unknown'?'gone':'unknown'}
  const place=r.result?.places?.[0]
  if(!place)return {state:'gone'}
  return {state:place.state,at:place.updatedAt,...(own&&place.state==='done'?facts(session):{})}
}
const refused=['invalid_argument','permission_denied','not_found','runtime_access_denied']
async function target(folder){
  const r=await ask('worktree.ps',{},'worktree','ps')
  const w=r?.result?.worktrees?.find(x=>x.workspaceKind==='folder'&&x.path&&samePath(x.path,folder))
  return w?(w.worktreeId.startsWith('folder:')?w.worktreeId:'id:'+w.worktreeId):'path:'+folder
}
export async function launch({folder,model,effort,prompt,operation}){
  const slash=model.indexOf('/'),agent=model.slice(0,slash),id=model.slice(slash+1)
  const r=await run(['agent','launch','--worktree',await target(folder),'--surface','chat','--agent',agent,'--model',id,...(effort?['--effort',effort]:[]),...(operation?['--retry-launch',operation]:[]),'--prompt',prompt],60000)
  const l=r.result?.launch||r.result,session=l?.outcome?.sessionId||l?.outcome?.orcaSessionId
  if(r.ok&&isSession(session))return {status:'sent',session}
  // Only the first try can fail for sure. A second one follows a launch that may have worked.
  if(!operation&&(r.missing||!r.ok&&refused.includes(r.error?.code)))return {status:'failed',reason:r.missing?'Orca를 실행하지 못함':r.error.message}
  // It may be running. The same operation is asked again and never as a new launch.
  return {status:'unknown',operation:r.error?.data?.operationId||operation||null}
}
export async function send(session,text){
  const r=await run(['agent','send',session,'--text',text])
  if(r.ok&&r.result?.status==='accepted')return 'sent'
  return r.missing||/Nothing was sent\.$/.test(r.error?.message||'')||[...refused,'agent_unknown'].includes(r.error?.code)?'failed':'unknown'
}
export async function makeFolder(root,name){
  const r=await run(['worktree','create','--repo','path:'+root,'--name',name,'--no-parent'],600000)
  const made=r.result?.worktree?.path||r.result?.path
  return r.ok&&made?{folder:made}:{reason:r.error?.message||'작업 폴더를 만들지 못함'}
}
export async function models(folder){
  const r=await run(['agent','models','--worktree',await target(folder)])
  if(!r.ok)return
  return r.result.flatMap(({agent,models})=>models.map(m=>({key:agent+'/'+m.id,label:m.label||m.id,efforts:[...new Set([...(m.efforts||[]),...(m.chatEfforts||[])].map(e=>e.value).filter(Boolean))]})))
}
export async function limits(){
  const r=await run(['account','list'])
  return r.ok?r.result:undefined
}
// Shows the panel. Called only when the person presses the status bar item or runs the command.
export async function openPanel(){
  const r=await run(['plugin','list']),found=r.result?.plugins?.filter(p=>p.status==='running'&&p.pluginKey?.endsWith('.rkard-workboard'))||[]
  return found.length===1&&(await run(['plugin','open',found[0].pluginKey,'--panel','board'])).ok===true
}
async function tabs(session){
  const {result}=await client().call('session.tabs.listAll',{})
  return result.snapshots.flatMap(w=>w.tabs.filter(t=>t.type==='agent-session'&&t.sessionId===session).map(t=>({w,t})))
}
// Closes the tab of a finished session. One that works again, shows twice or was written to by a
// person stays open. The conversation is kept by Orca either way.
export async function close(session){
  const now=await look(session)
  if(now.state==='gone')return 'closed'
  if(now.state!=='done')return 'busy'
  if(now.person!==false)return 'kept'
  try{
    const found=await tabs(session)
    if(found.length>1)return 'kept'
    if(!found.length)return 'closed'
    const [{w,t}]=found
    if(t.chatStatus?.state!=='done'||t.chatStatus.workingMode)return 'busy'
    const r=await client().call('session.tabs.close',{worktree:w.worktree,tabId:t.id,reason:'user'})
    return r.result?.closed?'closed':'kept'
  }catch{return 'busy'}
}
export async function show(session){
  const [found]=await tabs(session)
  if(!found)return false
  const folder=found.w.worktree.startsWith('folder:'),at={worktree:folder?found.w.worktree:'id:'+found.w.worktree,navigation:'host'}
  if(!folder)await client().call('worktree.activate',at)
  const r=await client().call('session.tabs.activate',{...at,tabId:found.t.id})
  return r.result?.activeTabId===found.t.id
}
