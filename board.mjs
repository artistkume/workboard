import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
import {parseArgs} from 'node:util'
import {VERSION,actorOf,call,openBoard,operations,person} from './api.mjs'
import {refuse} from './core/error.mjs'

// The command line. It turns options into one call of the local API and prints what came back.
//   node board.mjs <기능> [번호] --옵션 값      node board.mjs <기능> --help
const kinds={s:'string',n:'string',b:'boolean',j:'string',l:'string',i:'string'}
const flag=k=>k.replaceAll('_','-')
export function usage(name){
  if(!name)return ['작업판 '+VERSION,'사용법: node board.mjs <기능> [번호] --옵션 값','기능 하나의 사용법: node board.mjs <기능> --help','공통 옵션: --root 폴더, --input JSON 또는 - (표준 입력), --as external:이름','',
    ...Object.entries(operations).map(([k,o])=>k.padEnd(20)+o.help)].join('\n')
  const op=Object.hasOwn(operations,name)?operations[name]:refuse('no_operation','없는 기능입니다: '+name)
  const word={s:'글',n:'수',b:'',j:'JSON',l:'값(여러 번)',i:'번호'}
  return [name+' - '+op.help,...Object.entries(op.input).map(([k,[t,h]])=>('  --'+flag(k)+(word[t]?' <'+word[t]+'>':'')).padEnd(32)+h)].join('\n')
}
const json=(k,v)=>{try{return JSON.parse(v)}catch{refuse('bad_value','--'+flag(k)+' 값은 JSON이어야 합니다.',{field:k})}}
// A value may begin with a dash, as in --priority -1 or a text that is a list. It is joined to its
// option, unless it is itself an option of this operation.
function joined(args,options){
  const out=[],known=a=>/^--/.test(a)&&Object.hasOwn(options,a.slice(2).replace(/^no-/,'').split('=')[0])
  for(let i=0;i<args.length;i++){
    const a=args[i],next=args[i+1]
    if(known(a)&&options[a.slice(2)]?.type==='string'&&next?.startsWith('-')&&next!=='-'&&!known(next)){out.push(a+'='+next);i++}
    else out.push(a)
  }
  return out
}
const wrong={ERR_PARSE_ARGS_UNKNOWN_OPTION:'없는 옵션입니다',ERR_PARSE_ARGS_INVALID_OPTION_VALUE:'옵션의 값을 확인하세요'}
// A list is given by repeating the option, or once as JSON. Words in brackets are just words.
const many=x=>{try{const v=/^\s*\[/.test(x)?JSON.parse(x):x;return Array.isArray(v)?v:[x]}catch{return [x]}}
export function parse(name,args,stdin=()=>''){
  const op=Object.hasOwn(operations,name)?operations[name]:refuse('no_operation','없는 기능입니다: '+name+'. node board.mjs로 목록을 확인하세요.',{name})
  const options={root:{type:'string'},input:{type:'string'},as:{type:'string'},help:{type:'boolean'}}
  for(const [k,[t]] of Object.entries(op.input))options[flag(k)==='input'?'input-value':flag(k)]={type:kinds[t],...(t==='l'?{multiple:true}:{})}
  let given
  try{given=parseArgs({args:joined(args,options),options,allowPositionals:true,allowNegative:true})}catch(err){
    if(!wrong[err.code])throw err
    refuse('bad_field',wrong[err.code]+': '+(/'([^']+)'/.exec(err.message)?.[1]||'')+'. 사용법: node board.mjs '+name+' --help')
  }
  const {values,positionals}=given,input=values.input===undefined?{}:json('input',(values.input==='-'?stdin():values.input).replace(/^\uFEFF/,''))
  if(!input||typeof input!=='object'||Array.isArray(input))refuse('bad_value','--input 값은 JSON 객체여야 합니다.',{field:'input'})
  for(const [k,[t]] of Object.entries(op.input)){
    const v=values[flag(k)]
    if(v===undefined)continue
    // null clears a field, as in --group null.
    input[k]=v==='null'?null:t==='n'?Number(v):t==='j'?json(k,v):t==='l'?v.length===1&&v[0]==='null'?null:v.flatMap(many):v
    if(t==='n'&&input[k]!==null&&!Number.isFinite(input[k]))refuse('bad_value','--'+flag(k)+' 값은 수여야 합니다.')
  }
  // The number, or the words to look for, may stand without a name.
  const first=Object.keys(op.input).find(k=>['item','title','question','approval','text','key','id','attachment','backup','name'].includes(k))
  if(positionals.length>1||positionals.length&&(!first||input[first]!==undefined))refuse('bad_field','알 수 없는 값입니다: '+positionals.at(-1))
  if(positionals.length)input[first]=positionals[0]
  return {input,root:values.root,as:values.as,help:values.help}
}
// A chat that Orca opened says which one it is. Without that a person typed it.
export function caller(as,env=process.env){
  if(as){
    const [kind,...id]=as.split(':')
    if(kind!=='external'||!id.length)refuse('bad_actor','--as는 external:이름 형식입니다.')
    return actorOf('external',id.join(':'))
  }
  const id=env.ORCA_AGENT_SESSION_ID||env.CLAUDE_CODE_SESSION_ID||env.CODEX_THREAD_ID||env.CODEX_SESSION_ID
  if(id)return actorOf('ai',id)
  return env.CLAUDECODE||env.CODEX_SANDBOX||env.AI_AGENT?actorOf('ai','unnamed'):person()
}
export async function main(argv,{stdin,env=process.env}={}){
  const [name,...args]=argv
  if(!name||name==='help'||name==='--help')return usage(name==='help'?args[0]:undefined)
  const {input,root,as,help}=parse(name,args,stdin)
  if(help)return usage(name)
  const board=openBoard(root||env.WORKBOARD_ROOT||process.cwd())
  // A worker names the project and still means files of the folder it stands in.
  const here=root&&openBoard(process.cwd()).place
  if(here?.root===board.place.root)Object.assign(board.place,{from:here.from,checkout:here.checkout})
  try{return await call(board,name,input,caller(as,env))}finally{board.close()}
}
// The path may differ from the address of this file in letter case, or by a link.
const real=f=>{try{return pathToFileURL(fs.realpathSync.native(f)).href}catch{}}
if(process.argv[1]&&real(import.meta.filename)===real(process.argv[1])){
  try{
    const result=await main(process.argv.slice(2),{stdin:()=>fs.readFileSync(0,'utf8')})
    console.log(typeof result==='string'?result:JSON.stringify(result,null,process.stdout.isTTY?2:0))
  }catch(err){
    console.error(JSON.stringify({status:'error',code:err.details?err.code:'fault',message:err.details?err.message:'작업판 오류: '+err.message,...(err.details&&Object.keys(err.details).length?{details:err.details}:{})}))
    process.exitCode=1
  }
}
