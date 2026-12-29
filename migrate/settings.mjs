// What the settings of 3.x mean in 4.x. Only a value with one clear meaning is written to the
// project. What belongs to this PC becomes a file the person may take in, and the rest is listed.
export const roleOk=s=>typeof s==='string'&&/^[\p{L}\p{N}][\p{L}\p{N}_ .-]{0,39}$/u.test(s)
export const ownerSlot='오너 확인'
// The usual table of kinds of 3.x, for a project without its own.
const usual={simple:'단순 수정',code:'독립 구현',complex:'구조 변경',debug:'회귀 및 오류',integration:'통합',check:'묶음 검사',research:'조사와 검토',topic:'정할 주제',decide:'정할 것',tryout:'직접 확인할 것'}
export const kindTable=raw=>raw.kinds?Object.fromEntries(Object.entries(raw.kinds).map(([k,x])=>[k,{name:x.name,owner:x.line==='owner'}])):
  Object.fromEntries(Object.entries(usual).map(([k,name])=>[k,{name,owner:['decide','tryout'].includes(k)}]))
const gone={leadReview:'기획 검토함',decisions:'결정 문서 검사',relay:'오너 확인 봇',tidy:'자동 정리',pile:'합본과 묶음 검사',emergency:'긴급 줄'}

export function convertSettings(raw,usedSlots,usedKinds){
  const {config,routing,policy}=raw,left=[],rows={mode:'manual'}
  const slots=config?.slots||usedSlots.map(name=>({name}))
  const roles=slots.filter(s=>roleOk(s.name)&&s.name!==ownerSlot)
  if(roles.length)rows.roles=roles.slice(0,30).map(s=>({key:s.name}))
  for(const s of slots)if(!roles.includes(s)&&s.name!==ownerSlot)left.push('슬롯 이름 "'+s.name+'"은(는) 역할 이름으로 쓸 수 없음')
  const kinds=raw.kinds?Object.values(kindTable(raw)).map(k=>k.name):usedKinds
  if(kinds.length)rows.kinds=[...new Set(kinds)].slice(0,40)
  for(const [k,name] of Object.entries(gone))if(config?.[k])left.push(name+' 설정('+k+')은 4.x에 없는 기능')
  const shared=slots.filter(s=>s.resources?.length)
  if(shared.length)left.push('공유 자원 '+shared.map(s=>s.name+'('+s.resources.join(', ')+')').join(', ')+'. 4.x에는 자원 잠금이 없으므로 동시 실행 수로 조절')
  if(config?.management&&config.management!=='manual')left.push('관리 방식 '+config.management+'. 기본 실행 방식을 직접 실행으로 두었으므로 확인한 뒤 mode를 바꿀 것')
  if(config?.backup==='github')left.push('GitHub 백업은 4.x에 없는 기능. 백업 폴더를 외부 도구로 보관할 것')
  if(policy)left.push('Git 반영 확인과 채팅 닫기(automation.json)는 프로젝트와 실행 모듈에서 다시 정할 것')
  if(raw.intake)left.push('위임문 접수 설정(intake.json)은 4.x에 없는 기능')

  // Model names and places. Turning automatic assignment on stays with the person.
  const known=Object.entries(routing||{}).filter(([,v])=>typeof v?.key==='string'),models=known.filter(([,v])=>v.enabled).map(([,v])=>v.key),effort=routing?.assign?.effort
  const here={}
  if(['slow','normal','fast'].includes(routing?.speed))here.speed=routing.speed
  if(models.length)here.models=models
  if(models.length&&roles.length)here.executors=Object.fromEntries(roles.map(s=>[s.name,{use:'ai',models,...(effort?{effort:Object.fromEntries(models.map(m=>[m,effort]))}:{}),...(s.capacity?{max:s.capacity}:{})}]))
  const reserve=known.filter(([,v])=>v.min).map(([k,v])=>k+' '+v.min+'%')
  if(reserve.length)left.push('남겨 둘 사용량 '+reserve.join(', ')+'. 필요하면 quotas에서 다시 정할 것')
  return {rows,left,suggestion:Object.keys(here).length?{format:'rkard-workboard-settings',version:1,scope:'pc',common:{},here}:undefined}
}
