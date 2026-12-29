import path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {limits} from './orca.mjs'

const MIN=60000,spans=[300*MIN,7*1440*MIN]
// Models that spend one allowance together.
export const poolOf=key=>key.startsWith('antigravity/')&&!key.startsWith('antigravity/gemini')?'antigravity-other':key.split('/')[0]
const windowOf=(left,reset,span,at,now)=>Number.isFinite(left)&&left>=0&&left<=100&&Number.isFinite(reset)&&reset>now&&now-at<=15*MIN?{left,reset,span}:null
// A group with a window that could not be read is unknown as a whole. Some accounts have no short window.
export function fromOrca(result,now=Date.now()){
  const out={}
  for(const pool of ['claude','codex']){
    const c=result?.rateLimits?.[pool],who=c?.usageMetadata?.readingAccount,account=result?.[pool]
    if(!account||c?.status!=='ok'||c.error||result.rateLimits[pool+'Target']?.runtime!=='host'||
      (who?.accountId??null)!==(account.activeAccountIdsByRuntime?.host??account.activeAccountId??null))continue
    const list=[['session',0],['weekly',1]].filter(([k])=>!(k==='session'&&c.session===null)).map(([k,i])=>c[k]&&windowOf(100-c[k].usedPercent,c[k].resetsAt,spans[i],c.updatedAt,now))
    if(list.length&&list.every(Boolean))out[pool]=list
  }
  return out
}
export function fromAntigravity(raw,now=Date.now()){
  const buckets=raw?.command?.data?.groups?.flatMap(g=>g.buckets||[])||[],out={}
  for(const [pool,name] of [['antigravity','gemini'],['antigravity-other','3p']]){
    const list=['-5h','-weekly'].map((k,i)=>{
      const b=buckets.find(x=>x.id===name+k)
      return b?.remaining_fraction===1&&!b.reset_time?{left:100,reset:now+spans[i],span:spans[i]}:windowOf(b?.remaining_fraction*100,Date.parse(b?.reset_time),spans[i],now,now)
    })
    if(list.every(Boolean))out[pool]=list
  }
  return out
}
const agy=async()=>JSON.parse((await promisify(execFile)(process.env.WORKBOARD_AGY||(process.platform==='win32'?path.join(process.env.LOCALAPPDATA||'','agy/bin/agy.exe'):'agy'),['usage','--json'],{windowsHide:true,timeout:10000})).stdout)
// Reads only the makers that were asked for. Several asks at one moment share one answer, and an
// answer is good until its age or its first reset passes. Nothing is read on a timer.
export function usageReader({orca=limits,antigravity=agy,keep=5*MIN,now=Date.now}={}){
  const seen=new Map()
  async function one(source,force){
    const old=seen.get(source)
    if(old?.pending)return old.pending
    if(old&&!force&&now()-old.at<keep&&Object.values(old.data).flat().every(w=>w.reset>now()))return old.data
    const pending=(async()=>{
      try{return source==='orca'?fromOrca(await orca(),now()):fromAntigravity(await antigravity(),now())}catch{return {}}
    })()
    seen.set(source,{pending})
    const data=await pending
    seen.set(source,{at:now(),data})
    return data
  }
  return async(pools,{force=false}={})=>{
    const sources=[...new Set(pools.map(p=>p.startsWith('antigravity')?'antigravity':['claude','codex'].includes(p)?'orca':null).filter(Boolean))]
    return Object.assign({},...await Promise.all(sources.map(s=>one(s,force))))
  }
}
