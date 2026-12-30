import {refuse} from '../core/error.mjs'
import {find} from '../core/items.mjs'
import {endRun,holds,ownerOf,busy} from '../core/runs.mjs'
import {waitingFor} from '../core/query.mjs'
import {unassigned} from '../core/rules.mjs'
import * as orca from './ai/orca.mjs'
import {usageReader} from './ai/usage.mjs'
import {Dispatcher,HOST,limitsOf,noRoom,preview,unsaved} from './dispatch.mjs'
import {screenOpen} from './screen.mjs'

const item=['i','작업 번호']
let read
export const operations={
  'assign.status':{help:'역할별 자리와 기다리는 작업, 기다리는 이유. 기록만 읽는다',input:{},run:board=>{
    const s=board.settings,base={automatic:s.get('automatic'),paused:s.get('paused'),speed:s.get('speed'),limit:s.get('limit'),limitHere:s.get('limitHere'),host:HOST}
    const executors=s.get('executors'),names=[...new Set([...s.get('roles').map(r=>r.key),...Object.keys(executors)])]
    // hurried is what the speeding up before a reset may raise auto to.
    const limits=role=>({...limitsOf(s,role),...(s.get('accelerate')?{hurried:limitsOf(s,role,{fast:true}).auto}:{}),ready:!!executors[role]})
    if(!board.open())return {...base,busy:0,roles:names.map(role=>({role,busy:0,...limits(role),full:{auto:null,extra:null},waiting:0})),queue:[]}
    return board.read({kind:'user',name:'user'},b=>{
      const waiting=b.db.all("SELECT i.id,i.number,i.title,i.role,i.status,i.request,i.priority,i.created_at,coalesce(i.mode,g.mode,?) mode FROM items i LEFT JOIN items g ON g.id=i.group_id WHERE i.type='task' AND (i.request IS NOT NULL AND i.status IN ('waiting','held') OR i.status='waiting' AND coalesce(i.mode,g.mode,?)='auto') ORDER BY i.request IS NULL,i.priority DESC,i.number LIMIT 100",s.get('mode'),s.get('mode'))
      // full tells why the next task of the role has no place, given out by itself or asked for as an extra one.
      const full=role=>({auto:noRoom(b,{role},HOST)||null,extra:noRoom(b,{role,request:'extra'},HOST)||null})
      return {...base,busy:busy(b,undefined,HOST),roles:names.map(role=>({role,busy:busy(b,role,HOST),...limits(role),full:full(role),waiting:waiting.filter(x=>x.role===role).length})),
        queue:waiting.map(({id,...x})=>({...x,waits:waitingFor(b,{id,status:x.status}),unassigned:unassigned(b,x,{executors})}))}
    })
  }},
  'assign.preview':{help:'지금 배정하면 어떤 모델이 맡는지, 아니면 무엇을 기다리는지. 배정하지 않는다',input:{item},run:(board,{item})=>preview(new Dispatcher(board,{orca,usage:read??=usageReader()}),item)},
  'assign.release':{help:'담당이 이어갈 수 없는 작업에서 담당을 푼다. 기록은 남고 다시 배정할 수 있다',input:{item,reason:['s','사유']},run:(board,{item,reason},actor)=>board.tx(actor,b=>{
    const r=find(b,item,'task'),own=ownerOf(b,r.id)
    if(!own)return {status:'already',number:r.number}
    if(actor.kind!=='user'&&!holds(own,actor))refuse('not_allowed','다른 담당의 배정은 사용자가 풉니다.')
    endRun(b,{run:own.id,outcome:'returned',reason:reason||'담당 해제',hold:'manual'})
    b.db.run("UPDATE questions SET status='withdrawn' WHERE item_id=? AND kind='problem' AND status='open'",r.id)
    return {status:'released',number:r.number}
  })},
  folders:{help:'이 프로젝트와 담당이 쓰는 폴더에 저장하지 않은 변경이 있는지 지금 한 번 확인한다',input:{},run:async board=>{
    const list=[{folder:board.place.root,role:null},...Object.entries(board.settings.get('executors')).flatMap(([role,x])=>(x.folders||[]).map(folder=>({folder,role})))]
    return Promise.all(list.map(async x=>{const n=await unsaved(x.folder);return {...x,dirty:n===undefined?null:n>0,count:n??null}}))
  }},
  'session.open':{help:'담당 세션을 Orca에서 연다',input:{item},run:async(board,{item},actor)=>{
    if(actor.kind!=='user')refuse('not_allowed','세션 화면은 사용자가 엽니다.')
    const run=board.read(actor,b=>b.db.get('SELECT session,executor FROM runs WHERE item_id=? AND session IS NOT NULL ORDER BY started_at DESC LIMIT 1',find(b,item).id))
    if(!orca.isSession(run?.session))refuse('not_found','열 수 있는 담당 세션이 없습니다.')
    const ok=await orca.show(run.session).catch(()=>false)
    return ok?{status:'opened'}:refuse('closed','담당 세션이 닫혀 있습니다. Orca의 세션 기록에서 다시 열 수 있습니다.',{session:run.session})
  }},
  'screen.check':{help:'화면을 쓰는 도구가 쓰기 직전과 쓰는 동안 부른다. allowed가 false면 바로 멈춘다',input:{},run:board=>screenOpen(board.settings)}
}
