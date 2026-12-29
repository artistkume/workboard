// Whether a program may use the screen of this PC now. The tool that touches the screen asks just
// before and while it does. Nobody watches the person, and quiet hands are not a permission.
export function screenOpen(settings,now=Date.now()){
  const mode=settings.get('screen')
  if(mode==='always')return {allowed:true,mode,until:null}
  if(mode==='allowed-only')return settings.get('away')?{allowed:true,mode,until:null}:{allowed:false,mode,text:'사용자가 자리를 비웠다고 표시할 때까지',until:null}
  if(mode==='never')return {allowed:false,mode,text:'이 PC에서는 화면을 쓰지 않도록 설정됨',until:null}
  const {from,to}=settings.get('screenHours'),d=new Date(now),at=(t,day=0)=>{const [h,m]=t.split(':').map(Number);return +new Date(d.getFullYear(),d.getMonth(),d.getDate()+day,h,m)}
  for(const day of [-1,0,1]){
    const a=at(from,day),z=at(to,to>from?day:day+1)
    if(now>=a&&now<z)return {allowed:true,mode,until:z}
    if(now<a)return {allowed:false,mode,text:'화면을 쓸 시간까지',until:a}
  }
}
