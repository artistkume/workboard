import {poolOf} from './usage.mjs'

const MIN=60000
// A reading that failed is asked for again after this long, while something waits for it.
export const RETRY=30*MIN
const clock=t=>new Date(t).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
// Whether a group is spent right now, and until when.
export function spent(windows,now=Date.now()){
  const empty=(windows||[]).filter(w=>w.left<=1&&w.reset>now)
  return empty.length?Math.max(...empty.map(w=>w.reset)):null
}
// How much more is left than the time that is left asks for, on the longest window.
const slack=windows=>now=>{const w=windows?.at(-1);return w?.reset?w.left-(w.reset-now)*100/w.span:w?w.left-50:null}

// Decides from what it is given and reads nothing itself, so the preview and the real
// assignment cannot differ. One answer: a model with the reason, or what everything waits for.
export function choose({policy='priority',models=[],quotas={},usage={},catalog,effort,efforts={},now=Date.now()}){
  const options=(policy==='fixed'?models.slice(0,1):models).map(key=>{
    const pool=poolOf(key),q=quotas[pool]||{},known=catalog?.find(m=>m.key===key)
    const windows=usage[pool]||(q.left!==undefined?[{left:q.left}]:undefined),out=(reason,until)=>({key,pool,reason,...(until?{until}:{})})
    if(catalog&&!known)return out('이 PC에 없는 모델')
    const level=effort||efforts[key]||null
    if(level&&known?.efforts?.length&&!known.efforts.includes(level))return out('추론 강도 '+level+' 미지원')
    const base={key,pool,effort:level,slack:slack(windows)(now)}
    if(!windows){
      if(q.reserve||q.spread&&(q.over||'stop')==='stop')return out('사용량을 확인하지 못함',now+RETRY)
      return {...base,later:q.over==='prefer'&&!!q.spread}
    }
    const end=spent(windows,now)
    if(end)return out('한도 소진, '+clock(end)+' 초기화',end)
    const low=q.reserve?windows.find(w=>w.left<=q.reserve):undefined
    if(low)return out('남겨 둘 '+q.reserve+'%만 남음',low.reset)
    const long=windows.at(-1)
    if(q.spread&&long.reset){
      // The part kept back is taken out first. What remains is spread over the time to the reset.
      const share=100-(q.reserve||0),passed=1-(long.reset-now)/long.span,over=(100-long.left)-share*passed
      if(over>0){
        if((q.over||'stop')==='stop')return out('나눠 쓸 몫을 먼저 씀',Math.min(long.reset,now+over/share*long.span))
        return {...base,later:true}
      }
    }
    return {...base,later:false}
  })
  const open=options.filter(o=>!o.reason),first=open.filter(o=>!o.later),from=first.length?first:open
  const best=policy==='balance'?[...from].sort((a,b)=>(b.slack??-1e9)-(a.slack??-1e9))[0]:from[0]
  if(best){
    const passed=options.slice(0,options.indexOf(best)).filter(o=>o.reason).map(o=>o.key+' '+o.reason)
    const why={fixed:'고정 모델',priority:'우선순위',balance:'여유가 가장 많음'}[policy]
    return {model:best.key,effort:best.effort,pool:best.pool,policy,reason:[why,...passed].join(' / '),options}
  }
  const times=options.map(o=>o.until).filter(Boolean)
  return {wait:true,policy,reason:options.map(o=>o.key+' '+o.reason).join(' / ')||'이 역할에 쓸 모델을 정하지 않음',until:times.length?Math.min(...times):null,options}
}
// What to do with a worker whose allowance ran out in the middle of its task.
export function afterLimit({policy,usage,pool,resetSoon=60,now=Date.now()}){
  const until=spent(usage[pool],now)
  if(!until)return {do:'unknown'}
  if(policy==='fixed'||policy==='priority'&&until-now<=resetSoon*MIN)return {do:'wait',until}
  return {do:'hand',until}
}
