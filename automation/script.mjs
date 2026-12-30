import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {actorOf,openBoard} from '../core/board.mjs'
import {BoardError} from '../core/error.mjs'
import {find,lateResult} from '../core/items.mjs'
import {show} from '../core/query.mjs'
import {jobDone} from '../core/plans.mjs'
import {runOf} from '../core/runs.mjs'

// Runs the command set on this PC for a role that needs no AI. A small process of its own waits
// for it and writes the result, so the result arrives even if Orca closes in the meantime.
// A round of a schedule has no task, and each writes over the log of the one before.
export async function startScript({board,item,run,schedule,executor,folder=board.place.root}){
  const logs=path.join(board.place.data,'logs')
  fs.mkdirSync(logs,{recursive:true})
  const log=path.join(logs,(run||'schedule-'+schedule.schedule)+'.log'),timeout=executor.timeout||60,order={root:board.place.root,folder,...(schedule?{schedule:{schedule:schedule.schedule,due_at:schedule.due_at,name:schedule.name}}:{item:item.id,run}),command:executor.command,timeout}
  if(schedule)fs.writeFileSync(log,'')
  return new Promise(done=>{
    const p=spawn(process.execPath,[import.meta.filename],{cwd:board.place.root,detached:true,windowsHide:true,stdio:['pipe','ignore','ignore'],env:{...process.env,ELECTRON_RUN_AS_NODE:'1',WORKBOARD_LOG:log}})
    p.once('error',err=>done({reason:err.message}))
    p.stdin?.on('error',()=>{})
    p.once('spawn',()=>{p.stdin.end(JSON.stringify(order));p.unref();done({pid:p.pid,log,timeout})})
  })
}
// What the command started ends with it, or a program that is said to have stopped would go on.
function stopAll(p){
  try{process.platform==='win32'?execFileSync('taskkill',['/pid',String(p.pid),'/t','/f'],{windowsHide:true,stdio:'ignore',timeout:15000}):process.kill(-p.pid,'SIGKILL')}catch{p.kill('SIGKILL')}
}
// The end of a log. A command may write more than fits in memory.
function tail(file,most=65536){
  const fd=fs.openSync(file,'r')
  try{
    const size=fs.fstatSync(fd).size,bytes=Buffer.alloc(Math.min(size,most))
    fs.readSync(fd,bytes,0,bytes.length,size-bytes.length)
    return bytes.toString('utf8').trim()
  }finally{fs.closeSync(fd)}
}
// The work is done and cannot be done again just to report it, so a busy board is asked for longer.
async function patient(fn){
  for(let i=0;;i++)try{return fn()}catch(err){
    if(err.code!=='busy'||i>=20)throw err
    await new Promise(r=>setTimeout(r,3000))
  }
}
// Runs the command to its end. Its last line may be JSON with a summary.
async function execute({folder,root,command,timeout},given,more,log){
  const out=fs.openSync(log,'a')
  const {ELECTRON_RUN_AS_NODE,WORKBOARD_LOG,...env}=process.env
  const code=await new Promise(done=>{
    const [file,...args]=command
    const failed=err=>{fs.writeSync(out,err.message);done('error')}
    let p
    try{p=spawn(file==='node'?process.execPath:file,args,{cwd:folder,detached:process.platform!=='win32',windowsHide:true,stdio:['pipe',out,out],env:{...env,...(file==='node'&&ELECTRON_RUN_AS_NODE?{ELECTRON_RUN_AS_NODE}:{}),WORKBOARD_ROOT:root,...more}})}catch(err){return failed(err)}
    const timer=setTimeout(()=>{stopAll(p);done('timeout')},timeout*60000)
    p.once('error',err=>{clearTimeout(timer);failed(err)})
    p.once('close',c=>{clearTimeout(timer);done(c)})
    p.stdin.on('error',()=>{});p.stdin.end(JSON.stringify(given))
  })
  fs.closeSync(out)
  const text=tail(log)
  let told
  try{told=JSON.parse(text.split(/\r?\n/).at(-1)||'')}catch{}
  return {code,text,told,said:(told?.summary?String(told.summary):text).slice(-15000),
    problem:{timeout:'정한 시간 '+timeout+'분 안에 끝나지 않아 멈췄습니다. 실제 처리 여부를 확인하세요.',error:'명령을 시작하지 못했습니다. PC 설정 executors의 command를 확인하세요.'}[code]||'자동화가 종료 코드 '+code+'로 끝났습니다.'}
}
// A round of a schedule: exit 0 went well, 75 had nothing to do yet, anything else failed.
export async function workRound(order,log){
  const {code,text,said,problem}=await execute(order,order.schedule,{WORKBOARD_SCHEDULE:order.schedule.schedule},log)
  const board=openBoard(order.root),ok=code===0,later=code===75
  try{await patient(()=>board.tx(actorOf('automation'),b=>jobDone(b,{...order.schedule,ok,later,note:ok||later?said:problem+(text?'\n'+text.slice(-3000):'')+'\n실행 기록: '+log})))}finally{board.close()}
}
// exit 0 is done, and the last line may be JSON {"summary","files"}. exit 75 is "later": the task
// waits. Anything else goes to whoever takes the unsolved problems of the task.
export async function work(order,log){
  const board=openBoard(order.root),actor={...actorOf('automation'),id:order.run},at=openBoard(order.folder).place
  // Files it names are looked for in the folder it worked in.
  Object.assign(board.place,{from:at.from,checkout:at.root===board.place.root?at.checkout:null})
  const item=board.read(actor,b=>show(b,{item:order.item,history:0}))
  const {code,text,told,said,problem}=await execute(order,item,{WORKBOARD_ITEM:String(item.number),WORKBOARD_RUN:order.run},log),files=[{location:log,title:'실행 기록',kind:'log'}]
  const fail=(why,more=text)=>{
    board.call('attach',{item:order.item,...files[0],purpose:'result'},actor)
    board.call('escalate',{item:order.item,problem:why+(more?'\n'+more.slice(-3000):'')},actor)
  }
  // The task may have been canceled or handed on meanwhile. What was done is still kept.
  const over=()=>board.tx(actor,b=>{
    const r=runOf(b,order.run)
    if(!r.ended_at)return false
    if(r.outcome!=='done')lateResult(b,find(b,order.item),{id:r.id},(code===0?'':problem+'\n')+(said||'정상 종료')+'\n실행 기록: '+log)
    return true
  })
  const report=()=>{
    if(over())return
    try{
      if(code===0)board.call('complete',{item:order.item,summary:said||'정상 종료',files:[...files,...(Array.isArray(told?.files)?told.files:[])]},actor)
      else if(code===75)board.call('hold',{item:order.item,reason:(told?.summary?said:'자동화가 나중에 다시 하도록 요청함').slice(0,2000),...(told?.resume_at?{resume_at:told.resume_at}:{until:'manual'})},actor)
      else fail(problem)
    }catch(err){
      // What it told was refused, for example a file that is not there. The work itself was done.
      if(!(err instanceof BoardError)||err.code==='busy')throw err
      fail('자동화는 종료 코드 '+code+'로 끝났지만 결과를 기록하지 못했습니다. '+err.message)
    }
  }
  try{
    await patient(report)
    // A command cannot be woken like a chat. When its task may go on, it is run again.
    await patient(()=>board.tx(actor,b=>{
      const r=runOf(b,order.run)
      if(r.ended_at)return
      b.db.update('runs',r.id,{status:'ended',ended_at:b.now,outcome:'returned',slot:null})
      b.event('run.ended',r.item_id,'',{outcome:'returned'},undefined,r.id)
      if(r.origin==='now')b.db.update('items',r.item_id,{request:'next',requested_at:b.now})
    }))
  }finally{board.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href&&process.env.WORKBOARD_LOG){
  try{os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)}catch{}
  const log=process.env.WORKBOARD_LOG
  try{const order=JSON.parse(fs.readFileSync(0,'utf8'));await (order.schedule?workRound:work)(order,log)}catch(err){fs.appendFileSync(log,'\n'+err.stack);process.exitCode=1}
}
