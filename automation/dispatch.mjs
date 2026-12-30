import fs from 'node:fs'
import os from 'node:os'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {actorOf} from '../core/board.mjs'
import {find,request} from '../core/items.mjs'
import {awaited,blockers,closed,elsewhere,needed,unassigned} from '../core/rules.mjs'
import {modeOf} from '../core/query.mjs'
import * as Runs from '../core/runs.mjs'
import * as Plans from '../core/plans.mjs'
import {operations} from '../core/operations.mjs'
import {samePath} from '../core/place.mjs'
import {RETRY,afterLimit,choose} from './ai/choose.mjs'
import {poolOf} from './ai/usage.mjs'
import {givePlace,takePlace} from './places.mjs'
import {brief,goOn,news} from './prompt.mjs'
import {screenOpen} from './screen.mjs'

export const HOST=os.hostname()
const MIN=60000,me=actorOf('automation')
const living=pid=>{try{process.kill(pid,0);return true}catch(err){return err.code==='EPERM'}}
// Backups this process is making now. A round that names it and is not here was left without a result.
const making=new Set()
const backOff=n=>[1,5,15,60][Math.min(n,4)-1]*MIN
// How many files of one folder are not committed. A folder that is no repository has none to protect,
// and neither has any folder of a PC without Git.
export const unsaved=folder=>new Promise(done=>execFile('git',['--no-optional-locks','status','--porcelain'],{cwd:folder,windowsHide:true,timeout:20000,maxBuffer:1<<24,env:{...process.env,LC_ALL:'C'}},(err,out)=>
  done(!err?out.split('\n').filter(Boolean).length:/not a git repository/i.test(err.message)||err.code==='ENOENT'&&fs.existsSync(folder)?0:undefined)))
export const dirty=async folder=>{const n=await unsaved(folder);return n===undefined?undefined:n>0}

// How many workers a role may have here: auto for the queue, total with those the person asks for.
// max is what the settings of the role name, and why tells what makes auto less than that.
export function limitsOf(settings,role,{fast=false}={}){
  const speed=settings.get('away')&&settings.get('awaySpeed')||(fast?'fast':settings.get('speed'))
  const table=settings.get('speeds')[speed],x=settings.get('executors')[role],wish=table[role]??table['*']??1
  const places=x?.folder==='fixed'?x.folders.length:32,max=x?.max??null,total=Math.min(max??wish,places),auto=Math.min(wish,total)
  const why=auto<(max??wish)?[...(places===auto?[{key:'executors',folders:places}]:[]),...(wish===auto?[{key:'speeds',speed,count:wish}]:[])]:[]
  return {auto,total,max,why}
}
// Why there is no place for one more, by the limits of the role and of this project.
export function noRoom(b,r,host,fast){
  const limit=limitsOf(b.settings,r.role,{fast}),places=r.request==='extra'?limit.total:limit.auto,here=b.settings.get('limitHere')
  if(!places)return r.role+' 역할의 동시 실행 수가 0개임'
  if(Runs.busy(b,r.role,host)>=places)return r.role+' 자리 '+places+'개가 모두 사용 중'
  if(here&&Runs.busy(b,undefined,host)>=here)return '이 프로젝트의 동시 실행 수 '+here+'개가 찼음'
}
// One dispatcher serves one project. It acts when it is told that something changed and is
// otherwise still: it keeps no list of its own and works everything out from the database.
export class Dispatcher{
  #running;#again=false;#failed=new Map();#read=0;#errors=0;#named=new Set();#all=false;#looked=0;#met=new Set();wakeAt=null;starved=false;stopped=false
  constructor(board,{orca,usage,script,isDirty=dirty,now=Date.now,log=()=>{},host=HOST}){Object.assign(this,{board,orca,usage,script,isDirty,now,log,host})}
  get(key){return this.board.settings.get(key)}
  tx(fn){return this.board.tx(me,fn)}
  // Calls that come together become one round, and one more when something changed meanwhile.
  tick(){
    if(this.stopped)return Promise.resolve()
    if(this.#running){this.#again=true;return this.#running}
    return this.#running=(async()=>{
      try{
        do{this.#again=false;await this.#round()}while(this.#again&&!this.stopped)
        this.#errors=0
      }catch(err){
        // What this round did not get to is tried later, even if nothing changes until then.
        this.#wake(this.now()+backOff(++this.#errors))
        throw err
      }finally{this.#running=undefined}
    })()
  }
  // Called with the sessions an event named, or with none when it is time to look at all of them.
  // Looking is a part of the round, so a worker is never looked at while it is being spoken to.
  check(sessions){
    if(sessions)for(const s of sessions)this.#named.add(s)
    else this.#all=true
    return this.tick()
  }
  // Begins nothing more. Returns what is still going on, which may have a session to write down.
  stop(){this.stopped=true;return this.#running}
  async #round(){
    if(!this.board.open())return
    this.wakeAt=null;this.starved=false
    const every=this.get('checkMinutes')*MIN,named=this.#named
    if(!this.watched().length)this.#looked=this.now()
    const all=this.#all||this.now()-this.#looked>=every
    this.#named=new Set();this.#all=false
    try{await this.#look(all?null:named)}catch(err){this.#all=true;throw err}
    if(all)this.#looked=this.now()
    for(const step of [()=>this.#commands(),()=>this.get('automatic')&&this.#schedules(),()=>this.#backups(),()=>this.#settle(),()=>this.#remind(),()=>this.#tell(),()=>this.#fill(),()=>this.#tidy(named,all)]){
      if(this.stopped)return
      await step()
    }
    this.#wake(this.board.read(me,Plans.nextMoment))
    // Counted from the last look. Counted from now, a board that changes often would never look.
    if(this.watched().length)this.#wake(this.#looked+every)
  }
  #wake(at){if(at&&at>0)this.wakeAt=Math.min(this.wakeAt??Infinity,Math.max(at,this.now()+1000))}
  // Sessions that hold a task and work on this PC: those the board opened, and chats of the person
  // that Orca has shown here once. Nobody else is ever looked at.
  watched(){return this.board.open()?.all("SELECT * FROM runs WHERE ended_at IS NULL AND host=? AND status IN ('starting','running')",this.host)||[]}
  // Taken by a chat, and not known yet whether it is one of this Orca. A terminal or another PC never is.
  #newChats(){return this.board.open().all("SELECT * FROM runs WHERE ended_at IS NULL AND host IS NULL AND origin='manual' AND status='running' AND session IS NOT NULL")}

  async #schedules(){
    if(!this.board.read(me,b=>b.db.get('SELECT 1 x FROM schedules WHERE enabled=1 AND next_at<=? LIMIT 1',b.now)))return
    for(const job of this.tx(b=>Plans.due(b,{host:this.host})))if(job.job==='command'){
      const {reason,...s}=await this.script({board:this.board,schedule:job,executor:job.executor}).catch(err=>({reason:err.message}))
      this.tx(b=>s.pid?Plans.roundStarted(b,{...job,detail:{...s,host:this.host}}):Plans.jobDone(b,{...job,ok:false,note:reason}))
    }
    this.#commands()
  }
  // Backups and checks that have begun and that nobody works on, whoever began them. What the person
  // asks for runs without automatic assignment too. Each is taken first, so that it runs once.
  async #backups(){
    // After a day the number of the process may belong to another program.
    const key=o=>[this.board.place.root,o.schedule,o.due_at].join('|'),held=(o,{pid,host}=o.detail)=>pid&&(host===this.host&&pid===process.pid?making.has(key(o)):this.now()-o.at<1440*MIN&&(host!==this.host||living(pid)))
    const free=b=>Plans.openBackups(b,this.host).find(o=>!held(o))
    while(!this.stopped&&this.board.read(me,free)){
      const job=this.tx(b=>{const o=free(b);if(o)Plans.roundStarted(b,{...o,detail:{pid:process.pid,host:this.host}});return o})
      if(!job)return
      making.add(key(job))
      try{
        let ok=false,note=''
        try{const r=await this.jobs?.[job.job]?.(this.board);ok=!!r&&r.ok!==false;note=ok?r.status||'':'손상된 백업이 있습니다. 백업 화면에서 확인하세요.'}catch(err){note=err.message}
        this.tx(b=>Plans.jobDone(b,{...job,ok,note}))
      }finally{making.delete(key(job))}
    }
  }
  // Commands of schedules that still run. One that is gone would keep every later round from starting.
  #commands(){
    for(const o of this.board.read(me,Plans.openCommands)){
      const {pid,timeout=0,host}=o.detail,until=o.at+(timeout+5)*MIN
      if(this.now()<until&&(!pid||host!==this.host||living(pid)))this.#wake(until)
      else this.tx(b=>Plans.commandLost(b,o))
    }
  }
  // A problem is over when its cause is. Nobody has to put away what has settled itself.
  #settle(){
    const now=this.now(),days=this.get('longHold')
    for(const q of this.board.open().all("SELECT q.key,i.status,i.due_at,i.updated_at FROM questions q JOIN items i ON i.id=q.item_id WHERE q.status='open' AND q.kind='problem' AND q.key IS NOT NULL")){
      const kind=q.key.split(':')[0]
      const still=kind==='due'?!closed(q)&&q.due_at&&q.due_at<=now:kind==='closed'?['active','held'].includes(q.status):kind==='long'?days&&['waiting','held'].includes(q.status)&&q.updated_at<=now-days*1440*MIN:['launch','script','stopped'].includes(kind)?q.status==='held':true
      if(!still)this.withdraw(q.key)
    }
  }
  // A deadline somebody set, and a long wait only where the project asked to hear of it. Each once.
  #remind(){
    const db=this.board.open(),days=this.get('longHold'),now=this.now()
    const late=db.all("SELECT id,number,title,due_at at FROM items WHERE due_at<=? AND status NOT IN ('done','canceled')",now).map(x=>({...x,key:'due',text:'기한이 지났습니다.'}))
    const held="FROM items WHERE type='task' AND status IN ('waiting','held')"
    const long=days?db.all(`SELECT id,number,title,updated_at at ${held} AND updated_at<=?`,now-days*1440*MIN).map(x=>({...x,key:'long',text:days+'일 넘게 기다리고 있습니다.'})):[]
    for(const x of [...late,...long]){
      const key=[x.key,x.id,x.at].join(':')
      if(!db.get('SELECT 1 x FROM events WHERE key=?',key))this.tx(b=>{
        b.event('reminded',x.id,x.text,{},key)
        b.ask({kind:'problem',item:x.id,title:'#'+x.number+' '+x.title.slice(0,120)+': '+x.text,key:x.key+':'+x.id})
      })
    }
    const next=days&&db.value(`SELECT min(updated_at) ${held} AND updated_at>?`,now-days*1440*MIN)
    if(next)this.#wake(next+days*1440*MIN)
  }
  // ---- giving out tasks
  #queue(b){
    const asked=b.db.all("SELECT * FROM items WHERE type='task' AND request IS NOT NULL AND status IN ('waiting','held') ORDER BY requested_at,number")
    const waits=b.db.all("SELECT i.* FROM items i JOIN runs r ON r.item_id=i.id AND r.ended_at IS NULL WHERE i.status='held' AND i.request IS NULL AND i.resume_on IN ('ready','time') AND r.origin IN ('auto','now') AND r.host=? ORDER BY i.priority DESC,i.number",this.host)
    const auto=this.get('automatic')&&!this.get('paused')?b.db.all(`SELECT i.* FROM items i LEFT JOIN items g ON g.id=i.group_id WHERE i.type='task' AND i.request IS NULL AND i.role IS NOT NULL AND coalesce(i.mode,g.mode,?)='auto'
      AND (i.status='waiting' OR i.status='held' AND i.resume_on IN ('ready','time') AND NOT EXISTS(SELECT 1 FROM runs r WHERE r.item_id=i.id AND r.ended_at IS NULL))
      AND NOT EXISTS(SELECT 1 FROM links l JOIN items p ON p.id=l.to_id WHERE l.kind='needs' AND l.from_id IN (i.id,i.group_id) AND p.status<>'done') ORDER BY i.priority DESC,i.number`,this.get('mode')):[]
    return [...asked,...waits,...auto]
  }
  // Asked again in the transaction that takes a place.
  #noRoom(b,r,fast){return noRoom(b,r,this.host,fast)}
  // Why a task cannot go now, or how it would go. The preview asks the same, and wants to know the
  // model even when there is no place.
  async plan(r,{look=false}={}){
    const b=this.board.context(me),own=Runs.ownerOf(b,r.id)
    const stop=(kind,text,until)=>({stop:kind,text,until})
    const stops=blockers(b,r)
    if(stops.length)return stop('blocked',stops.map(s=>s.text).join(', '))
    if(r.status==='active'||own&&(own.host!==this.host||!['auto','now'].includes(own.origin)))return stop('owned','담당이 있음')
    const none=unassigned(b,r,{own}),x=this.get('executors')[r.role]
    if(none)return stop(none.kind,none.text)
    if(r.needs_screen){
      const s=screenOpen(this.board.settings,this.now())
      if(!s.allowed)return stop('screen',s.text,s.until)
    }
    // What the person asks for after a failure is tried at once.
    const back=this.#failed.get(r.role)
    if(back?.until>this.now()&&!(r.request&&r.requested_at>back.at))return stop('failed','실행 요청 실패 뒤 다시 시도할 때까지',back.until)
    const hurry=this.get('accelerate'),taken=!look&&this.#noRoom(b,r,hurry)
    if(taken)return stop('full',taken)
    let choice={},fast=false
    if(x.use==='ai'){
      const goes=own?.session&&own.model,policy=x.policy||this.get('policy'),models=x.models?.length?x.models:this.get('models'),quotas=this.get('quotas')
      const pools=goes?[poolOf(own.model)]:[...new Set(models.map(poolOf))]
      const usage=hurry||!goes&&(policy!=='fixed'||pools.some(p=>quotas[p]?.spread||quotas[p]?.reserve))?await this.usage(pools):{}
      if(goes)choice={model:own.model,effort:own.effort,pool:pools[0],reason:'기존 담당이 이어서 함'}
      else{
        await this.#models()
        choice=choose({policy,models,quotas,usage,catalog:this.catalog,effort:r.effort,efforts:x.effort,now:this.now()})
      }
      if(choice.wait)return {...stop('model',choice.reason,choice.until),choice}
      fast=hurry&&(usage[choice.pool]||[]).some(w=>w.reset&&w.reset-this.now()<=this.get('resetSoon')*MIN&&w.left>=40)
    }
    const full=this.#noRoom(b,r,fast)
    return full?{...stop('full',full),choice}:{go:true,executor:x,choice,fast,own}
  }
  // The models this PC has, read when one is first needed and again after some hours.
  async #models(){
    if(this.#read&&this.now()-this.#read<360*MIN)return
    this.#read=this.now()
    this.catalog=await Promise.resolve(this.orca.models?.(this.board.place.root)).catch(()=>undefined)
  }
  // Who worked last in a folder, however its path was written.
  #lastIn(folder){
    const db=this.board.open(),names=db.all('SELECT DISTINCT folder FROM runs WHERE host=? AND folder IS NOT NULL',this.host).map(x=>x.folder).filter(f=>samePath(f,folder))
    return names.length?db.get("SELECT r.item_id FROM events e JOIN runs r ON r.id=e.run_id WHERE e.kind IN ('run.started','run.resumed') AND r.host=? AND r.folder IN (SELECT value FROM json_each(?)) ORDER BY e.id DESC LIMIT 1",this.host,JSON.stringify(names))?.item_id:undefined
  }
  // Unsaved work in a folder belongs to the task that was there last. That task may always go on
  // with it, also through another worker. Nobody else gets the folder until the work is saved.
  async #mayUse(r,folder){
    const last=this.#lastIn(folder)
    if(last===r.id)return true
    const d=await this.isDirty(folder)
    if(d===false)return true
    const goesOn=last&&this.board.open().get("SELECT 1 x FROM items i WHERE i.id=? AND i.status NOT IN ('done','canceled') AND (i.request IS NOT NULL OR EXISTS(SELECT 1 FROM runs r WHERE r.item_id=i.id AND r.ended_at IS NULL))",last)
    if(!goesOn)this.left=d===undefined?folder+' 폴더를 확인하지 못함':folder+' 폴더에 저장하지 않은 변경이 남음'
    return false
  }
  async #seat(r,{executor:x,own}){
    this.left=undefined
    const db=this.board.open(),live=db.all("SELECT role,slot,folder,json_extract(detail,'$.alone') alone FROM runs WHERE host=? AND slot IS NOT NULL",this.host)
    const taken=new Set(live.filter(l=>l.role===r.role).map(l=>l.slot)),used=folder=>live.some(l=>l.alone&&samePath(l.folder,folder))
    const free=(slot=0)=>{while(taken.has(slot))slot++;return slot}
    const slotOf=folder=>{const i=x.folders.findIndex(f=>samePath(f,folder));return i<0||taken.has(i)?free(x.folders.length):i}
    // A worker that waited goes back to its own folder, also when the settings no longer name it.
    if(own?.session&&own.folder){
      if(JSON.parse(own.detail).alone&&(used(own.folder)||!await this.#mayUse(r,own.folder)))return
      return {folder:own.folder,slot:x.folder==='fixed'?slotOf(own.folder):free()}
    }
    const before=db.all("SELECT folder,json_extract(detail,'$.alone') alone FROM runs WHERE item_id=? AND host=? AND folder IS NOT NULL ORDER BY started_at DESC,rowid DESC",r.id,this.host)
    if(x.folder==='new')return {slot:free(),folder:before.find(f=>!f.alone&&!samePath(f.folder,this.board.place.root)&&fs.existsSync(f.folder))?.folder||null}
    if(x.folder!=='fixed')return {slot:free(),folder:this.board.place.root}
    const mine=f=>before.length>0&&samePath(f,before[0].folder)
    for(const folder of [...x.folders.filter(mine),...x.folders.filter(f=>!mine(f))])
      if(!used(folder)&&await this.#mayUse(r,folder))return {folder,slot:slotOf(folder),alone:1}
  }
  async #fill(){
    const skip=new Set(),full=new Set(),kind=r=>(r.request||'')+r.role,queue=()=>this.board.read(me,b=>this.#queue(b))||[],told=this.get('diagnose')
    // After each start the queue is read again, since another program may have taken or changed
    // what was next.
    for(let list=queue(),i=0;i<list.length&&!this.stopped;i++){
      if(skip.has(list[i].id)||full.has(kind(list[i])))continue
      const {r,ask}=this.board.read(me,b=>{const r=find(b,list[i].id);return {r,ask:needed(b,r,'start','',{ask:false}).some(a=>a.status==='none')}})
      skip.add(r.id)
      if(ask)this.tx(b=>needed(b,find(b,r.id),'start'))
      const began=performance.now(),p=await this.plan(r)
      if(told)this.#diagnose(r,p,performance.now()-began)
      if(!p.go){
        this.#wake(p.until)
        if(p.stop==='full')full.add(kind(r))
        continue
      }
      const seat=await this.#seat(r,p)
      if(!seat){
        this.#leftOver(r.role)
        // One that waits for its own folder keeps nobody else from a free one.
        if(!p.own?.session)full.add(kind(r))
        continue
      }
      // A run keeps one ticket for as long as it lives. If this fails half way, the ticket is
      // taken back when somebody needs it and no run holds it.
      const place=p.own?.session&&JSON.parse(p.own.detail).place||randomUUID()
      if(!takePlace(place,this.board.place.file,this.get('limit'))){this.starved=true;return}
      if(!await this.#begin(r,p,seat,place))givePlace(place)
      list=queue();i=-1
    }
  }
  // Written when the answer differs from the last one, or the note itself would be the next change.
  #diagnose(r,p,ms){
    const text=p.text||p.choice?.reason||'',stop=p.stop||null,last=this.board.open().get("SELECT text,data FROM events WHERE item_id=? AND kind='diagnosis' ORDER BY id DESC LIMIT 1",r.id)
    if(last?.text!==text||JSON.parse(last.data).stop!==stop)this.tx(b=>b.event('diagnosis',r.id,text,{stop,options:p.choice?.options||null,ms:Math.round(ms)}))
  }
  #leftOver(role){
    if(this.left)this.tx(b=>b.ask({kind:'problem',title:role+' 작업 폴더를 다시 쓸 수 없습니다.',body:this.left+'. 변경을 커밋하거나 옮긴 뒤 이 알림을 확인 처리하면 다시 배정합니다.',key:'folder:'+role}))
  }
  async #begin(r,p,seat,place){
    const {choice,executor:x,own,fast}=p,screen=r.needs_screen?{screen:true}:{}
    if(own?.session){
      const woke=this.tx(b=>{
        if(this.#noRoom(b,r,fast))return
        const w=Runs.wakeRun(b,{run:own.id,slot:seat.slot,host:this.host})
        if(w.status==='running')Runs.note(b,own.id,{place,...screen})
        return w
      })
      if(woke?.status!=='running')return false
      const text=this.board.read(me,b=>{const n=news(b,own);return {upTo:n.upTo,text:goOn(r,this.board.place.root,['기다리던 조건이 갖춰졌습니다.',...n.lines].join('\n'))}})
      const now=this.board.open().get('SELECT * FROM runs WHERE id=?',own.id)
      if(await this.#say(now,text.text,text.upTo)==='failed')await this.#unheard(now)
      return true
    }
    // The last worker was a command, or whether it ever began was not known. Nobody is there to be
    // told to go on, and the person has let it run again.
    if(own)r={...r,request:r.request||'next',requested_at:r.requested_at||this.now()}
    const claim=this.tx(b=>{
      const now=find(b,r.id)
      if(this.#noRoom(b,r,fast)||now.version!==r.version||blockers(b,now).length||unassigned(b,now,{own}))return
      if(own){
        Runs.endRun(b,{run:own.id,outcome:'lost',reason:'확인한 뒤 다시 실행'})
        request(b,r.id,r.request,r.requested_at)
      }
      // One that takes over from a lost worker was not asked for by the person.
      const over=b.db.value("SELECT origin FROM runs WHERE item_id=? AND ended_at=? AND outcome IN ('lost','handed_over') AND origin='auto' LIMIT 1",r.id,r.requested_at)
      const c=Runs.claim(b,{item:r.id,executor:x.use==='ai'?'orca':'script',model:choice.model,effort:choice.effort,role:r.role,slot:seat.slot,folder:seat.folder,host:this.host,origin:over||(r.request?'now':'auto'),reason:choice.reason,
        detail:{place,alone:seat.alone||0,told:b.db.revision(),...screen,...(r.request?{asked:r.request}:{}),...(choice.policy?{policy:choice.policy}:{})}})
      return c.status==='claimed'?{...c,text:brief(b,r.id)}:undefined
    })
    if(!claim)return false
    this.withdraw('folder:'+r.role)
    let folder=seat.folder
    if(!folder){
      const made=await (async()=>this.orca.makeFolder(this.board.place.root,'task-'+r.number+'-'+claim.run.slice(0,4)))().catch(err=>({reason:err.message}))
      if(!made.folder){this.#launchFailed(r,claim.run,made.reason);return false}
      folder=made.folder
      this.tx(b=>b.db.update('runs',claim.run,{folder}))
    }
    if(x.use==='script'){
      const {reason,...s}=await this.script({board:this.board,item:r,run:claim.run,executor:x,folder}).catch(err=>({reason:err.message}))
      if(s.pid)this.tx(b=>Runs.attached(b,{run:claim.run,detail:s}))
      else this.#launchFailed(r,claim.run,reason)
      return !!s.pid
    }
    // Whatever goes wrong while asking, the session may have opened.
    const launch=async more=>{try{return await this.orca.launch({folder,model:choice.model,effort:choice.effort,prompt:claim.text,...more})}catch(err){this.log(err);return {status:'unknown'}}}
    let got=await launch()
    if(got.status==='unknown'&&got.operation)got=await launch({operation:got.operation})
    if(got.status==='sent'){
      this.#failed.delete(r.role)
      this.withdraw('launch:'+r.role)
      this.tx(b=>Runs.attached(b,{run:claim.run,session:got.session}))
      return true
    }
    if(got.status==='failed'){this.#launchFailed(r,claim.run,got.reason);return false}
    return !this.#unsure(claim.run,'Orca가 응답하지 않아 실행 여부를 알 수 없습니다. '+folder+' 폴더에서 열린 세션이 있으면 그대로 두고, 없으면 작업을 재개하세요.')
  }
  // It may be working. The task stays taken so that nobody does it twice, unless the worker has
  // spoken meanwhile: then it is known to run.
  #unsure(run,body){
    return this.tx(b=>{
      const now=Runs.runOf(b,run)
      if(now.session||Runs.pauseRun(b,{run,reason:'담당 세션이 열렸는지 확인하지 못함'}).status!=='held')return false
      const r=find(b,now.item_id)
      b.ask({kind:'problem',item:r.id,title:'#'+r.number+' 담당 세션이 열렸는지 확인해 주세요.',body,key:'launch:'+r.id})
      return true
    })
  }
  withdraw(key){if(this.board.open().get("SELECT 1 x FROM questions WHERE key=? AND status='open'",key))this.tx(b=>operations.withdraw.run(b,{key}))}
  // Nothing started, so the task goes back unharmed. The next try waits longer each time.
  #launchFailed(r,run,reason){
    const n=(this.#failed.get(r.role)?.n||0)+1,until=this.now()+backOff(n)
    this.#failed.set(r.role,{n,until,at:this.now()});this.#wake(until)
    this.tx(b=>{
      Runs.endRun(b,{run,outcome:'failed',reason:'실행 요청 실패: '+(reason||'')})
      if(r.request)request(b,r.id,r.request,r.requested_at)
      if(n>=2)b.ask({kind:'problem',title:r.role+' 담당을 실행하지 못했습니다.',body:reason||'',key:'launch:'+r.role})
    })
  }
  // ---- talking to workers
  async #say(run,text,upTo){
    const sent=await this.orca.send(run.session,text).catch(()=>'unknown')
    // An answer that got lost is not sent twice. If it did not arrive, the worker stops and is asked again.
    if(sent!=='failed')this.tx(b=>Runs.note(b,run.id,{said:this.now(),told:Math.max(upTo??0,JSON.parse(run.detail).told??0)}))
    else this.log('message to '+run.session+' failed')
    return sent
  }
  // It did not arrive. Only a session that Orca no longer has is replaced. Any other one is asked
  // again when it is looked at next.
  async #unheard(run){if((await this.orca.look(run.session).catch(()=>({}))).state==='gone')this.#lost(run)}
  async #tell(){
    for(const run of this.watched())if(run.session&&run.executor==='orca'&&!Runs.byHand(run)){
      const detail=JSON.parse(run.detail),r=this.board.open().get('SELECT * FROM items WHERE id=?',run.item_id)
      const {upTo,lines}=this.board.read(me,b=>news(b,run))
      // The screen may be taken back by the person, the hour or a setting. All of them count.
      const s=r.needs_screen&&screenOpen(this.board.settings,this.now()),turned=s&&(detail.screen??true)!==s.allowed
      if(turned)lines.push(s.allowed?'이제 화면을 쓸 수 있습니다.':({hours:'화면을 쓸 시간이 끝났습니다.',never:'화면 사용이 금지됐습니다.'}[s.mode]||'사용자가 돌아왔습니다.')+' 화면 사용을 바로 멈추고 진행 지점을 남긴 뒤 hold --until ready 하세요. 다시 쓸 수 있을 때 이어집니다.')
      if(s?.allowed)this.#wake(s.until)
      if(lines.length&&await this.#say(run,`[작업 #${r.number}] ${lines.join('\n')}`,upTo)==='failed')continue
      if(turned)this.tx(b=>Runs.note(b,run.id,{screen:s.allowed}))
    }
  }
  // ---- looking after them
  async #look(sessions){
    for(const run of [...this.watched(),...this.#newChats()]){
      if(this.stopped)return
      const met=run.host||this.#met.has(run.id)
      if(sessions&&met&&!sessions.has(run.session))continue
      if(Runs.byHand(run)){this.#met.add(run.id);await this.#chat(run);continue}
      const detail=JSON.parse(run.detail)
      if(detail.pid)this.#script(run,detail)
      // The plugin stopped between taking the task and hearing back.
      else if(!run.session){if(this.now()-run.started_at>5*MIN)this.#unsure(run.id,'실행을 요청한 뒤 결과를 받지 못했습니다. 이 작업을 하는 세션이 있으면 그대로 두고, 없으면 작업을 재개하세요.')}
      else{
        const s=await this.orca.look(run.session).catch(()=>({state:'unknown'}))
        if(s.state==='gone')this.#lost(run)
        // What it did before it was last spoken to says nothing about what it does now.
        else if(s.state==='done'&&!(s.at<detail.said&&this.now()-detail.said<MIN))await this.#stopped(run,s)
      }
    }
  }
  // The person's own chat is never spoken to, replaced or closed. It may be opened again and go on.
  async #chat(run){
    const {state}=await this.orca.look(run.session,{own:false}).catch(()=>({state:'unknown'})),key='closed:'+run.item_id
    if(state==='unknown'||!run.host&&state==='gone')return
    const gone=state==='gone'
    if(run.host&&gone===!!JSON.parse(run.detail).gone)return
    this.tx(b=>{
      if(Runs.runOf(b,run.id).ended_at)return
      b.db.update('runs',run.id,{host:this.host})
      Runs.note(b,run.id,{gone})
      const r=find(b,run.item_id)
      if(gone)b.ask({kind:'problem',item:r.id,title:'#'+r.number+' 담당 세션이 닫혔습니다.',body:'직접 연 세션이 작업을 맡은 채 닫혔습니다. 이어서 하려면 그 세션을 다시 열고, 다른 담당에게 맡기려면 담당을 해제하세요.',key})
      else operations.withdraw.run(b,{key})
    })
  }
  #script(run,{pid,timeout}){
    // It stops itself when its time is over, so a later process of that number is another one.
    if(!(this.now()-run.started_at>(timeout+5)*MIN)&&living(pid))return
    if(this.board.open().get('SELECT ended_at FROM runs WHERE id=?',run.id)?.ended_at)return
    // It ended without a word. Whether it did its work is not known, so it is not run again.
    this.tx(b=>{
      const r=find(b,run.item_id)
      Runs.pauseRun(b,{run:run.id,reason:'자동화가 결과를 남기지 않고 끝남'})
      b.ask({kind:'problem',item:r.id,title:'#'+r.number+' 자동화의 결과를 받지 못했습니다.',body:'실제로 처리됐는지 확인한 뒤 완료하거나, 다시 실행해도 되면 재개하세요.',key:'script:'+r.id})
    })
  }
  #hand(run,outcome,reason){
    this.tx(b=>{
      if(b.db.get('SELECT ended_at FROM runs WHERE id=?',run.id).ended_at)return
      Runs.endRun(b,{run:run.id,outcome,reason})
      // Taken over even while new assignments are paused: this task had already begun.
      request(b,run.item_id,'next')
    })
  }
  #lost(run){
    // Workers that vanish one after another without having written anything would be replaced for ever.
    const db=this.board.open(),runs=db.all('SELECT id,session,outcome FROM runs WHERE item_id=? ORDER BY started_at DESC,rowid DESC',run.item_id)
    const end=runs.findIndex(x=>x.id!==run.id&&x.outcome!=='lost'||db.get('SELECT 1 x FROM events WHERE item_id=? AND actor=? LIMIT 1',run.item_id,'ai:'+x.session))
    if((end<0?runs.length:end)<3)return this.#hand(run,'lost','담당 세션을 찾을 수 없음')
    this.tx(b=>{
      if(Runs.endRun(b,{run:run.id,outcome:'lost',reason:'담당 세션이 계속 사라짐',hold:'manual'}).status==='already')return
      const r=find(b,run.item_id)
      b.ask({kind:'problem',item:r.id,title:'#'+r.number+' 담당 세션이 계속 사라집니다.',body:'세 번 이어서 기록 없이 사라졌습니다. Orca에서 담당 세션이 열리는지 확인한 뒤 작업을 재개하세요.',key:'stopped:'+r.id})
    })
  }
  async #stopped(run,s){
    const r=this.board.open().get('SELECT * FROM items WHERE id=?',run.item_id)
    if(r.status!=='active')return
    if(s.limited){
      const pool=poolOf(run.model),usage=await this.usage([pool],{force:true})
      const x=this.get('executors')[r.role]||{},policy=x.policy||this.get('policy')
      const next=afterLimit({policy,usage,pool,resetSoon:this.get('resetSoon'),now:this.now()})
      // Nobody new is started for a task that was left to others meanwhile.
      if(next.do==='hand'&&!this.board.read(me,b=>elsewhere(b,r))){
        const models=x.models?.length?x.models:this.get('models')
        const other=choose({policy,models,quotas:this.get('quotas'),usage:{...await this.usage(models.map(poolOf)),[pool]:usage[pool]},catalog:this.catalog,effort:r.effort,efforts:x.effort,now:this.now()})
        // With nobody to take it, the one who began goes on after the reset.
        if(other.model)return this.#hand(run,'handed_over','사용 한도 소진. 다음 담당에게 인계')
      }
      this.tx(b=>Runs.pauseRun(b,{run:run.id,reason:'사용 한도 초기화를 기다림',until:next.until??this.now()+RETRY}))
      return
    }
    if(['cancellation','interruption'].includes(s.outcome)&&s.person){
      this.tx(b=>Runs.pauseRun(b,{run:run.id,reason:'사용자가 담당 세션을 멈춤'}))
      return
    }
    // It asked the person and ended its turn, as it should. It gives back its place until it is told.
    const waits=this.tx(b=>{
      const on=awaited(b,find(b,run.item_id))
      return on.length>0&&Runs.pauseRun(b,{run:run.id,reason:on.map(x=>x.text).join(', ')+' 기다림',on:'ready'})
    })
    if(waits)return
    const count=this.tx(b=>{
      const last=b.db.value("SELECT max(id) FROM events WHERE run_id=? AND kind='run.nudged'",run.id)
      const moved=last&&b.db.value('SELECT 1 FROM events WHERE item_id=? AND id>? AND actor=? LIMIT 1',run.item_id,last,'ai:'+run.session)
      if(moved)Runs.nudged(b,{run:run.id,reset:true})
      return Runs.nudged(b,{run:run.id})
    })
    if(count<=2){
      const n=this.board.read(me,b=>news(b,run))
      if(await this.#say(run,goOn(r,this.board.place.root,['아직 결과가 제출되지 않았습니다.',...n.lines].join('\n')),n.upTo)==='failed')await this.#unheard(run)
      return
    }
    this.tx(b=>{
      Runs.pauseRun(b,{run:run.id,reason:'담당이 결과 없이 여러 번 멈춤'})
      b.ask({kind:'problem',item:r.id,title:'#'+r.number+' 담당이 결과 없이 멈췄습니다.',body:'두 번 이어서 진행하도록 요청했지만 결과가 없습니다. 담당 세션을 열어 확인하거나 담당을 해제하세요.',key:'stopped:'+r.id})
    })
  }
  // ---- closing finished sessions
  // One that has just ended is tried until it is quiet. After that only its own event, or a look at
  // all of them, comes back to it.
  async #tidy(named,all){
    const db=this.board.open(),now=this.now()
    for(const run of db.all("SELECT * FROM runs WHERE outcome IN ('done','canceled') AND executor='orca' AND origin IN ('auto','now') AND host=? AND session IS NOT NULL AND ended_at>? AND json_extract(detail,'$.tab') IS NULL",this.host,now-7*1440*MIN)){
      if(this.stopped)return
      if(!all&&!named.has(run.session)&&now-run.ended_at>=30*MIN)continue
      if(db.get('SELECT 1 x FROM runs WHERE session=? AND ended_at IS NULL',run.session))continue
      const end=await this.orca.close(run.session).catch(()=>'busy')
      if(end!=='busy')this.tx(b=>Runs.note(b,run.id,{tab:end}))
      // Its last answer may still be on its way. The end of that answer comes as an event.
      else if(now-run.ended_at<30*MIN)this.#wake(now+this.get('checkMinutes')*MIN)
    }
  }
}
export async function preview(d,number){
  return d.board.open()?d.plan(d.board.read(me,b=>find(b,number,'task')),{look:true}).then(p=>({item:number,...(p.go?{starts:true}:{starts:false,waits:p.stop,text:p.text,until:p.until??null}),model:p.choice?.model||null,effort:p.choice?.effort||null,reason:p.choice?.reason||null,options:p.choice?.options||null,mode:d.board.read(me,b=>modeOf(b,find(b,number)))})):null
}
