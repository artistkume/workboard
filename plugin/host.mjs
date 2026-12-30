import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {BoardError,actorOf,call,openBoard,person} from '../api.mjs'
import {changeJson,home,readJson,samePath} from '../core/place.mjs'
import {pathOf} from '../core/files.mjs'
import {Dispatcher} from '../automation/dispatch.mjs'
import {lastRound,openBackups} from '../core/plans.mjs'
import {startScript} from '../automation/script.mjs'
import * as orcaTools from '../automation/ai/orca.mjs'
import {usageReader} from '../automation/ai/usage.mjs'
import {dataFiles,watchFolder} from './watch.mjs'
import {installLaunchers} from './launcher.mjs'

const auto=actorOf('automation')
const opener=file=>process.platform==='win32'?['explorer.exe',[file]]:process.platform==='darwin'?['open',[file]]:['xdg-open',[file]]
const LONGEST=2**31-1
// One project the plugin serves. It holds the board open, hears of changes, and passes them on.
class Project{
  constructor(board,plugin){
    this.board=board;this.plugin=plugin;this.scope=board.place.root;this.slow=0;this.using=0;this.ended=new Set()
    this.revision=this.db()?.revision()||0;this.round=this.rounds()
    this.dispatcher=new Dispatcher(board,{orca:plugin.tools,usage:plugin.usage,script:startScript,log:plugin.log})
    this.dispatcher.jobs={backup:b=>call(b,'backup.create',{kind:'regular'},auto),verify:b=>call(b,'backup.verify',{full:true},auto)}
    this.listen()
  }
  // A board that cannot be opened is told once here. The panel gets the reason with its own calls.
  db(){
    try{return this.closed?undefined:this.board.open()}catch(err){
      if(this.fault!==err.message)this.plugin.log(err)
      this.fault=err.message
    }
  }
  rounds(){return this.db()&&this.board.read(auto,lastRound)}
  // A project without records has no folder to watch. Its root tells when one is made.
  listen(){
    this.watcher?.stop()
    const {data,root}=this.board.place,ready=fs.existsSync(data),near=path.dirname(data)
    this.watching=ready
    this.watcher=ready?watchFolder(data,dataFiles,()=>this.changed()):watchFolder(...(fs.existsSync(near)?[near,[path.basename(data)]]:[root,['.workboard']]),()=>{this.listen();this.changed()})
  }
  changed(){
    if(this.closed)return
    // The folder came, went away, or is not reported on any more.
    if(this.watching!==fs.existsSync(this.board.place.data)||!this.watcher.on())this.listen()
    if(!this.db())return
    try{
      const news=this.board.call('changes',{after:this.revision})
      const round=this.rounds(),ran=round!==this.round
      this.round=round
      // A scheduled command writes no history when nothing about it changed. Only the pages want to know.
      if(news.revision===this.revision&&!news.all){if(ran)this.plugin.post('changed',{scope:this.scope,...news,kinds:['schedule.round']});return}
      if(ran)news.kinds?.push('schedule.round')
      const from=this.revision
      this.revision=news.revision
      this.plugin.post('changed',{scope:this.scope,...news})
      void this.act()
      this.plugin.wakeOthers(this)
      void this.plugin.status()
      this.plugin.notices(this,from)
      this.watchSpeed()
    }catch(err){
      this.plugin.log(err)
      // Nobody tells of this change again.
      if(err.code==='busy'&&!this.closed){clearTimeout(this.again);this.again=setTimeout(()=>this.changed(),5000)}
    }
  }
  // Something may be startable now. Opening or refreshing the panel never comes here.
  act(sessions){return this.closed?Promise.resolve():this.guard(sessions===undefined?this.dispatcher.tick():this.dispatcher.check(sessions||undefined))}
  // The result is often written in the same breath as the turn ends.
  heard(id){
    this.ended.add(id)
    clearTimeout(this.soon)
    this.soon=setTimeout(()=>{const ids=[...this.ended];this.ended.clear();void this.act(ids)},this.plugin.settle??3000)
  }
  // Kept open while the panel waits for an answer from it.
  async use(fn){this.using++;try{return await fn()}finally{this.using--}}
  async guard(work){
    try{await work}catch(err){if(!this.closed)this.plugin.log(err)}
    if(!this.closed)this.setTimer()
  }
  setTimer(){
    clearTimeout(this.timer)
    const at=this.dispatcher.wakeAt
    if(at)this.timer=setTimeout(()=>this.act(null),Math.min(LONGEST,Math.max(1000,at-Date.now())))
    this.timer?.unref?.()
  }
  watchSpeed(){
    const t=this.board.timing
    if(!t||t.slow-this.slow<5)return
    this.slow=t.slow
    this.board.call('ask',{title:'작업판 저장이 자주 느려집니다.',body:'진단을 실행해 원인을 확인하세요.',key:'slow'},auto)
  }
  // Whether anything here goes on without the panel.
  busy(){
    const db=this.db()
    return !!db&&(this.using>0||this.board.settings.get('automatic')||!!db.get("SELECT 1 x FROM items WHERE request IS NOT NULL AND status IN ('waiting','held') LIMIT 1")||!!db.get("SELECT 1 x FROM runs WHERE ended_at IS NULL AND host=? LIMIT 1",this.dispatcher.host)||this.board.read(auto,b=>openBackups(b,this.dispatcher.host)).length>0)
  }
  // What is still going on may have a session to write down, so the board closes after it.
  close(){
    this.closed=true
    for(const t of [this.timer,this.soon,this.again])clearTimeout(t)
    this.watcher.stop()
    const rest=this.dispatcher.stop()
    if(!rest)return this.board.close()
    return rest.catch(this.plugin.log).then(()=>this.board.close())
  }
}

export class Plugin{
  constructor(orca,{tools=orcaTools,usage=usageReader()}={}){
    this.orca=orca;this.tools=tools;this.usage=usage;this.projects=new Map();this.uploads=new Map();this.issued=new Set();this.sent=''
    this.log=err=>orca.log?.('작업판: '+(err?.stack||err))
    this.post=(name,data)=>orca.panels.post(name,data)
  }
  async start(){
    try{installLaunchers()}catch(err){this.log(err)}
    const {orca}=this
    for(const name of ['context','call','upload','open'])orca.panels.handle(name,input=>this[name](input||{}))
    orca.commands.register('showQuestions',async()=>{
      if(!await this.tools.openPanel?.())return '오른쪽 작업판 탭을 열어 주세요.'
    })
    orca.events.on('workspace.changed',({context})=>this.focus(context?.workspaceId))
    for(const e of ['workspace.created','workspace.removed'])orca.events.on(e,()=>this.discover())
    orca.events.on('agent.status.changed',e=>this.heard(e))
    fs.mkdirSync(home(),{recursive:true})
    // A setting of this PC may turn assignment on for a project that nobody has open.
    this.settings=watchFolder(home(),['pc.json'],()=>{this.settings.again();return this.discover()})
    const now=await orca.host.call('workspace.readContext',{}).catch(()=>null)
    await this.focus(now?.workspaceId)
    await this.discover()
    return this
  }
  project(folder){
    // A linked checkout leads to the board of its main one.
    const board=openBoard(folder),key=[...this.projects.keys()].find(k=>samePath(k,board.place.root))
    if(key)return this.projects.get(key)
    const p=new Project(board,this)
    this.projects.set(p.scope,p)
    return p
  }
  async folders(){
    const {workspaces}=await this.orca.host.call('workspace.list',{})
    return workspaces.filter(w=>(w.hostId==='local'||w.hostId===null)&&w.path&&path.isAbsolute(w.path)&&fs.existsSync(w.path))
  }
  async focus(id){
    const turn=this.turn=(this.turn||0)+1
    let p=null
    try{
      const w=id&&(await this.folders()).find(w=>w.id===id)
      if(turn!==this.turn||this.stopped)return
      p=w?this.project(w.path):null
    }catch(err){this.log(err)}
    if(p?.scope===this.focused?.scope&&this.known)return
    this.known=true
    this.focused=p
    this.post('project',await this.context())
    await this.status()
    this.trim()
  }
  // Finds the projects that have to go on by themselves. Runs when Orca starts, when a workspace
  // comes or goes and when settings change, never by the clock.
  async discover(){
    if(this.stopped)return
    if(this.finding){this.findAgain=true;return}
    this.finding=true
    try{
      do{
        this.findAgain=false
        const seen=new Set()
        for(const w of await this.folders())try{
          if(this.stopped)return
          const board=openBoard(w.path)
          if(seen.has(board.place.root))continue
          seen.add(board.place.root)
          if(!fs.existsSync(board.place.file))continue
          const p=this.project(board.place.root)
          // Not waited for. One that takes long to start something keeps the others from nothing.
          if(p.busy())void p.act(null)
        }catch(err){this.log(err)}
        this.trim()
      }while(this.findAgain)
      await this.status()
    }catch(err){this.log(err)}finally{this.finding=false}
  }
  trim(){for(const [k,p] of this.projects)if(p!==this.focused&&!p.busy()){p.close();this.projects.delete(k)}}
  // Orca names the chat in the key of its pane. Only a session that holds a task of ours matters.
  heard(e){
    if(e.state==='working')return
    const id=/^structured-agent-session-([0-9a-f-]{36})/.exec(e.paneKey||'')?.[1]
    if(!id)return
    for(const p of this.projects.values()){
      if(!p.db()?.get("SELECT 1 x FROM runs WHERE session=? AND host=? AND (ended_at IS NULL OR origin IN ('auto','now') AND json_extract(detail,'$.tab') IS NULL) LIMIT 1",id,p.dispatcher.host))continue
      p.heard(id)
    }
  }
  // A place on this PC may have come free for a project that found none.
  wakeOthers(from){for(const p of this.projects.values())if(p!==from&&p.dispatcher.starved)void p.act()}

  async context(){const p=this.focused;if(p)this.issued.add(p.scope);return p?{scope:p.scope,name:p.board.place.name,root:p.scope}:null}
  async #answer(fn){
    try{return {ok:true,result:JSON.parse(JSON.stringify(await fn()??null))}}
    catch(err){
      if(!(err instanceof BoardError))this.log(err)
      return {ok:false,error:err instanceof BoardError?{code:err.code,message:err.message,details:err.details}:{code:'fault',message:'작업판에서 오류가 났습니다. 다시 시도해도 같으면 진단을 실행하세요.'}}
    }
  }
  // Only projects the panel was given are reached. What was asked for one stays with it, even when the person has moved on to another.
  #scoped(scope){
    if(!this.issued.has(scope)||this.stopped)throw new BoardError('moved','프로젝트가 바뀌었습니다. 새 화면에서 다시 시도하세요.')
    return this.project(scope)
  }
  call({scope,name,input}){return this.#answer(async()=>{
    const p=this.#scoped(scope),result=await p.use(()=>call(p.board,name,input||{},person()))
    if(!p.watching)p.changed()
    return result
  })}
  upload({scope,id,index,total,data,input}){return this.#answer(async()=>{
    const p=this.#scoped(scope),bad=()=>{throw new BoardError('bad_value','자료를 받지 못했습니다. 다시 붙여넣으세요.')}
    if(typeof id!=='string'||!Number.isInteger(total)||total<1||total>200||!Number.isInteger(index)||typeof data!=='string'||data.length>900000)bad()
    const parts=index===0?[]:this.uploads.get(id)||bad()
    if(parts.length!==index)bad()
    if(index===0&&this.uploads.size>3)this.uploads.delete(this.uploads.keys().next().value)
    parts.push(data);this.uploads.set(id,parts)
    if(index<total-1)return {status:'more'}
    this.uploads.delete(id)
    return p.use(()=>call(p.board,'attach',{...input,data:Buffer.concat(parts.map(x=>Buffer.from(x,'base64'))).toString('base64')},person()))
  })}
  open({scope,attachment}){return this.#answer(async()=>{
    const p=this.#scoped(scope),a=p.board.read(person(),b=>b.db.get('SELECT * FROM attachments WHERE id=?',String(attachment)))
    const file=a&&pathOf(p.board,a)
    if(!file||!fs.existsSync(file))throw new BoardError('missing','연결한 원본을 찾지 못했습니다. 새 위치로 다시 연결하세요.')
    // A program is shown in its folder, never started from a card.
    const [cmd,args]=/\.(exe|bat|cmd|com|ps1|psm1|vbs|vbe|js|jse|mjs|cjs|wsf|msi|scr|pif|cpl|lnk|url|jar|py|pyw|sh|reg|hta)$/i.test(file)?opener(path.dirname(file)):opener(file)
    spawn(cmd,args,{detached:true,stdio:'ignore'}).on('error',this.log).unref()
    return {status:'opened'}
  })}
  async status(){
    const db=this.focused?.db()
    const n=db?db.value("SELECT (SELECT count(*) FROM questions WHERE status='open' AND archived=0)+(SELECT count(*) FROM approvals WHERE status='pending')"):0
    const stuck=db?db.value("SELECT count(*) FROM questions WHERE status='open' AND archived=0 AND kind='problem'"):0
    const next={id:'questions',icon:'bell',visible:n>0,text:'확인할 일 '+n,tone:stuck?'danger':'accent',tooltip:'작업판에서 질문, 승인과 문제를 확인'}
    const key=JSON.stringify(next)
    if(key===this.sent)return
    this.sent=key
    await this.orca.host.call('statusBar.update',next).catch(err=>{this.sent='';this.log(err)})
  }
  // Each event is told once, whichever way the panel is opened or refreshed.
  notices(p,from){
    const file=path.join(home(),'state.json'),id=p.board.open().project()
    // A number this board has not reached belongs to a file that was replaced.
    const last=readJson(file).told?.[id]||0,told=Math.max(from,last<=p.revision?last:0),notify=p.board.settings.get('notify'),watch=p.board.settings.get('watch')
    const all=[]
    for(let at=told,part;at<p.revision;at=part.at(-1).id){part=p.board.call('history',{after:at,limit:500});if(!part.length)break;all.push(...part)}
    const list=all.filter(e=>['question.asked','problem','approval.requested','status','schedule.result'].includes(e.kind))
    const say=[]
    for(const e of list){
      if(e.kind==='status'){
        if(e.data.to!=='done')continue
        const r=p.board.call('show',{item:e.item,history:1})
        const asked=r.runs[0]?.origin==='now'
        if(watch.includes(e.item)||r.type==='group'&&notify.group||asked&&notify.requested)say.push({item:e.item,title:'완료: '+r.title,body:e.text})
      }else if(e.kind==='schedule.result'){if(notify.schedule)say.push({title:'예약 '+(e.data.ok?'완료: ':'실패: ')+e.text})}
      else say.push({item:e.item,title:{'question.asked':'질문: ',problem:'확인 필요: ','approval.requested':'승인 요청: '}[e.kind]+e.text,need:true})
    }
    if(!say.length)return
    changeJson(file,s=>{(s.told??={})[id]=p.revision})
    this.post('notice',{scope:p.scope,list:say.slice(0,20)})
    if(notify.system)for(const x of say.length>3?[{title:'작업판 알림 '+say.length+'건',body:say.map(s=>s.title).join('\n').slice(0,300)}]:say)
      void this.orca.host.call('notifications.show',{title:x.title.slice(0,100),body:(x.body||p.board.place.name).slice(0,300)}).catch(this.log)
  }
  stop(){
    this.stopped=true
    this.settings?.stop()
    const rest=[...this.projects.values()].map(p=>p.close())
    this.projects.clear();this.focused=null
    return Promise.all(rest)
  }
}
export const start=(orca,options)=>new Plugin(orca,options).start()
