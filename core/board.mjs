import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {Database} from './db.mjs'
import {BoardError,refuse} from './error.mjs'
import {locate,olderRecords} from './place.mjs'
import {Settings} from './settings.mjs'
import {accept,operations} from './operations.mjs'

// The one way in. The panel, the commands, the dispatcher and outside programs all open a board
// for a folder and call an operation by name.
export function person(){return {kind:'user',name:'user'}}
export function actorOf(kind,id){
  if(kind==='user')return person()
  if(!['ai','external','automation'].includes(kind)||id!==undefined&&!/^[\w.:@/+ -]{1,120}$/u.test(id))refuse('bad_actor','실행한 쪽을 확인하지 못했습니다.')
  return {kind,id,name:id?kind+':'+id:kind}
}
export class Board{
  #db
  constructor(place){
    this.place=place
    this.settings=new Settings(()=>this.open(),()=>this.open()?.project()||place.root)
  }
  // Undefined while the project has no records. Looking at a project never makes a file.
  // Beside records of 3.x a new board is made only when somebody chose to leave them.
  open(create=false,{leave=false}={}){
    const older=create&&!leave&&!this.#db&&olderRecords(this.place)
    if(older)refuse('older_board','3.x 작업판의 기록이 있어 새 작업판을 만들지 않았습니다. 기록을 옮기려면 node ~/.rkard-workboard/migrate.mjs plan, 옮기지 않고 새로 시작하려면 begin을 실행하세요.',{older})
    if(!this.#db&&(create||fs.existsSync(this.place.file)))this.#db=new Database(this.place,{create:true})
    return this.#db
  }
  get timing(){return this.#db?.timing}
  context(actor){
    const db=this.#db,now=Date.now(),b={db,now,actor,place:this.place,settings:this.settings}
    b.hash=text=>createHash('sha256').update(text).digest('hex')
    b.digest=(...parts)=>b.hash(JSON.stringify(parts))
    // Everything that happens is told here, inside the same transaction as the change.
    b.event=(kind,item,text='',data={},key,run)=>db.insert('events',{at:now,item_id:item??null,run_id:run??null,actor:actor.name,kind,text:String(text),data:JSON.stringify(data),...(key?{key}:{})})
    b.ask=input=>operations.ask.run(b,input)
    b.other=dir=>openBoard(dir)
    b.requestApproval=input=>operations['approval.request'].run(b,input)
    return b
  }
  // Several changes that belong together, for modules that live next to the core.
  tx(actor,fn){this.open(true);return this.#db.tx(()=>fn(this.context(actor)))}
  read(actor,fn){return this.open()?this.#db.read(()=>fn(this.context(actor))):undefined}
  call(name,given={},actor=person()){
    const op=Object.hasOwn(operations,name)?operations[name]:refuse('no_operation','없는 기능입니다: '+name,{name})
    const input=accept(name,op,given)
    if(typeof op.write==='function'?!op.write(input):!op.write){
      if(!this.open()&&!op.empty)return typeof op.none==='function'?op.none(this):op.none
      return op.plain?op.run(this.#db?this.context(actor):{place:this.place,settings:this.settings,actor,now:Date.now()},input):this.#db.read(()=>op.run(this.context(actor),input))
    }
    // Refused before a file is made for a project that has none.
    if(op.leave&&actor.kind!=='user')refuse('not_allowed','옛 기록을 옮길지는 사용자가 정합니다.')
    this.open(true,op)
    const ready=op.prepare?op.prepare(this.context(actor),input):input
    return this.#db.tx(()=>op.run(this.context(actor),ready))
  }
  close(){this.#db?.close();this.#db=undefined}
}
export const openBoard=dir=>new Board(locate(dir))
export {BoardError}
