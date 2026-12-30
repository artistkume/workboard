'use strict'
// Settings, each with who it belongs to and where its value comes from. The names, defaults and
// checks are the board's own. Only the shape of the field is chosen here.
const areaNames={work:'작업과 자동화',approval:'승인',auto:'실행 환경',ai:'AI 모델',screen:'화면',notice:'알림',data:'백업과 진단'}
const fromNames={default:'기본값',project:'이 프로젝트',pc:'이 PC 전체','pc-project':'이 PC의 이 프로젝트',personal:'내 공통 설정','personal-project':'내 설정, 이 프로젝트'}
const sectionNames={attention:'확인할 일',active:'진행 중',next:'다음 작업',shown:'표시 전용',held:'보류',groups:'과제',schedules:'예약',done:'최근 완료'}
const noticeNames={group:'과제 완료',schedule:'예약 결과',requested:'직접 실행한 작업의 완료',system:'Orca 바탕화면 알림으로도 받기'}
const policyNames={fixed:'고정',priority:'순서대로',balance:'여유가 많은 것'}
const screenNames={never:'쓰지 않음','allowed-only':'자리 비움으로 표시한 동안만',hours:'정한 시간에만',always:'언제나'}
const whenFullNames={next:'다음 빈자리에서',extra:'한도 안에서 추가'}
const number=(label,v,set,rest={})=>h('input',{type:'number','aria-label':label,value:v??'',oninput:e=>set(e.currentTarget.value===''?null:+e.currentTarget.value),...rest})
const words=(label,v,set,rest={})=>h('input',{type:'text','aria-label':label,value:v??'',oninput:e=>set(e.currentTarget.value),...rest})
// Blank lines stay while they are being written and go when the value is saved.
const listing=(label,v,set,rest={})=>h('textarea',{'aria-label':label,rows:Math.max(2,Math.min(6,(v||[]).length+1)),value:(v||[]).join('\n'),oninput:e=>set(e.currentTarget.value.split('\n')),...rest})
const tidy=v=>v.map(x=>x.trim()).filter(Boolean)
const either=names=>({now:true,field:(v,set,r)=>pick(r.label,names,v,x=>set(x||null))})
const flag={now:true,field:(v,set,r)=>check(v?'켬':'끔',v,set,{'aria-label':r.label})}
const count=(empty,rest)=>({field:(v,set,r)=>h('div.pair',{},number(r.label,v,set,{min:1,...rest}),empty&&small(empty))})
const lined={field:(v,set,r)=>listing(r.label,v,set,{placeholder:'한 줄에 하나씩'}),clean:tidy}
const move=(list,i,by)=>{const a=[...list],[x]=a.splice(i,1);a.splice(i+by,0,x);return a}

const editors={
  mode:either(modeNames),speed:either(speedNames),awaySpeed:either({'':'바꾸지 않음',...speedNames}),whenFull:either(whenFullNames),policy:either(policyNames),screen:either(screenNames),
  escalate:{now:true,field:(v,set,r)=>pick(r.label,[['user','나'],...roles().map(x=>[x,x])],v,set)},
  kinds:lined,categories:lined,instructions:lined,models:lined,
  maxGroups:count('비우면 제한 없음'),limitHere:count('비우면 PC 전체 수만 지킴'),longHold:count('일. 비우면 알리지 않음'),limit:count('개'),checkMinutes:count('분',{min:2}),resetSoon:count('분',{min:5}),
  roles:{field:(v,set)=>h('div.table',{},v.map((x,i)=>h('div.pair',{key:'role:'+i},words('역할 이름',x.key,t=>set(v.map((y,j)=>j===i?{...y,key:t}:y)),{placeholder:'이름',size:10}),words('맡는 일',x.about,t=>set(v.map((y,j)=>j===i?{...y,about:t}:y)),{placeholder:'맡는 일 (선택)'}),tool('역할 빼기','x',()=>set(v.filter((_,j)=>j!==i))))),button('역할 추가',()=>set([...v,{key:''}]),{ico:'plus'})),
    clean:v=>v.filter(x=>x.key.trim()).map(x=>({key:x.key.trim(),...(x.about?.trim()?{about:x.about.trim()}:{})}))},
  approvals:{field:(v,set)=>approvalPicks(v,[],set)},
  backup:{field:(v,set)=>h('div.pair',{},small('정기'),number('정기 백업 수',v.regular,n=>set({...v,regular:n}),{min:1}),small('중요 변경 전'),number('중요 변경 전 백업 수',v.before,n=>set({...v,before:n}),{min:1}))},
  backupFolder:{field:(v,set,r)=>words(r.label,v,t=>set(t||null),{placeholder:'비우면 기본 위치'}),clean:v=>v?.trim()||null},
  screenHours:{field:(v,set)=>h('div.pair',{},h('input',{type:'time','aria-label':'시작',value:v.from,oninput:e=>set({...v,from:e.currentTarget.value})}),'~',h('input',{type:'time','aria-label':'끝',value:v.to,oninput:e=>set({...v,to:e.currentTarget.value})}))},
  sections:{field:(v,set)=>h('ol.order',{},[...v,...Object.keys(sectionNames).filter(k=>!v.includes(k))].map((k,i)=>{const on=v.includes(k);return h('li',{key:'section:'+k},check(sectionNames[k],on,x=>set(x?[...v,k]:v.filter(y=>y!==k))),h('span.push'),on&&tool(sectionNames[k]+' 위로','up',()=>set(move(v,i,-1)),{disabled:i===0}),on&&tool(sectionNames[k]+' 아래로','down',()=>set(move(v,i,1)),{disabled:i===v.length-1}))}))},
  notify:{now:true,field:(v,set)=>h('div.checks.tall',{},Object.entries(noticeNames).map(([k,t])=>check(t,!!v[k],on=>set({...v,[k]:on}))))},
  watch:{field:(v,set,r)=>words(r.label,v.join(', '),t=>set(t.split(/[,\s]+/)),{placeholder:'작업 번호. 예: 12, 15'}),clean:v=>v.map(x=>+String(x).replace('#','')).filter(Boolean)},
  views:{field:v=>h('div',{},v.length?v.map(x=>h('span.tag',{},x.name)):small('없음'),small(' 작업 목록의 필터에서 저장하고 지웁니다.'))},
  speeds:{field:(v,set)=>h('div.scroll',{tabindex:0,role:'region','aria-label':'속도별 실행 수'},h('table',{},h('thead',{},h('tr',{},h('th',{},'역할'),Object.keys(speedNames).map(s=>h('th',{scope:'col'},s==='custom'?'직접':speedNames[s])))),h('tbody',{},[...new Set([...roles(),...Object.values(v).flatMap(Object.keys)].filter(r=>r!=='*')),'*'].map(r=>h('tr',{},h('th',{scope:'row'},r==='*'?'그 밖의 역할':r),Object.keys(speedNames).map(s=>h('td',{},number((r==='*'?'그 밖의 역할':r)+' '+speedNames[s],v[s][r],n=>{const {[r]:_,...rest}=v[s];set({...v,[s]:n===null?rest:{...rest,[r]:n}})},{min:0,max:32}))))))))},
  executors:{field:executorField,clean:v=>Object.fromEntries(Object.entries(v).map(([k,x])=>[k,Object.fromEntries(Object.entries({...x,...(x.models?{models:tidy(x.models)}:{}),...(x.folders?{folders:tidy(x.folders)}:{}),...(x.command?{command:tidy(x.command)}:{})}).filter(([,y])=>y!==null&&y!==''&&!(Array.isArray(y)&&!y.length)&&!(typeof y==='object'&&!Array.isArray(y)&&!Object.keys(y).length)))]))},
  quotas:{field:quotaField}
}
for(const k of ['approvals.viaChat','automatic','paused','away','accelerate','diagnose'])editors[k]=flag

function executorField(v,set){
  const names=[...new Set([...roles(),...Object.keys(v)])]
  if(!names.length)return small('먼저 역할을 정하세요.')
  return h('div.table',{},names.map(name=>{
    const x=v[name],put=y=>set({...v,[name]:{...x,...y}})
    return h('fieldset',{key:'exec:'+name},h('legend',{},name),
      line('실행',pick(name+' 실행 방법',[['','자동 배정 안 함'],['ai','AI 세션'],['script','스크립트']],x?.use,u=>{if(u)return put({use:u});const {[name]:_,...rest}=v;set(rest)})),
      x?.use==='ai'&&[line('모델',listing(name+' 모델',x.models,m=>put({models:m}),{placeholder:'한 줄에 하나. 비우면 기본 모델 순서'})),line('선택',pick(name+' 모델 선택',[['','기본 정책'],...Object.entries(policyNames)],x.policy,p=>put({policy:p||null}))),
        tidy(x.models||[]).length>0&&line('추론 강도',h('div.table',{},tidy(x.models).map(m=>h('div.pair',{},small(m.split('/').at(-1)),pick(m+' 추론 강도',[['','기본'],...['low','medium','high','xhigh','max'].map(e=>[e,e])],x.effort?.[m],e=>{const {[m]:_,...rest}=x.effort||{};put({effort:e?{...rest,[m]:e}:rest})})))))],
      x?.use==='script'&&[line('명령',listing(name+' 명령',x.command,c=>put({command:c}),{placeholder:'프로그램과 인자를 한 줄에 하나씩'})),line('제한 시간',h('div.pair',{},number(name+' 제한 시간',x.timeout,n=>put({timeout:n}),{min:1}),'분'))],
      x&&[line('작업 폴더',pick(name+' 작업 폴더',{'':'프로젝트 폴더',base:'프로젝트 폴더',new:'작업마다 새로 만들기',fixed:'정한 폴더 재사용'},x.folder,f=>put({folder:f||null}))),
        x.folder==='fixed'&&line('폴더 목록',listing(name+' 폴더 목록',x.folders,f=>put({folders:f}),{placeholder:'한 줄에 하나. 전체 경로'})),
        line('최대 동시 실행',h('div.pair',{},number(name+' 최대 동시 실행',x.max,n=>put({max:n}),{min:0,max:32}),small('비우면 작업 속도의 수')),limitNote(name))])
  }))
}
// What the saved values come to. A number that is still being written changes nothing yet.
function limitNote(name){
  const st=P.data?.status,s=st?.roles.find(y=>y.role===name)
  return s?.ready?h('div',{},small('저장된 설정: '+limitText(st,s))):null
}
function quotaField(v,set){
  const key='quota:new',names=Object.keys(v)
  return h('div.table',{},names.map(n=>{const x=v[n],put=(k,y)=>{const {[k]:_,...rest}=x;set({...v,[n]:y===null||y===''||y===false?rest:{...rest,[k]:y}})};return h('fieldset',{key:'quota:'+n},h('legend',{},n),
      check('초기화까지 고르게 나눠 쓰기',!!x.spread,y=>put('spread',y)),line('남겨 둘 비율',h('div.pair',{},number(n+' 남겨 둘 비율',x.reserve,y=>put('reserve',y),{min:0,max:100}),'%')),
      line('목표를 넘으면',pick(n+' 목표를 넘으면',{'':'기본',stop:'새 배정 멈춤',prefer:'다른 모델 먼저'},x.over,y=>put('over',y))),line('조회할 수 없을 때 남은 비율',h('div.pair',{},number(n+' 남은 비율',x.left,y=>put('left',y),{min:0,max:100}),'%')),
      button('빼기',()=>{const {[n]:_,...rest}=v;set(rest)}))}),
    h('div.pair',{},input(key,'한도 그룹 이름',{placeholder:'한도 그룹. 예: claude'}),button('추가',()=>{const n=written(key).trim();if(n){forget(key);set({...v,[n]:v[n]||{}})}})))
}

function settingRow(r){
  const key='set:'+r.key,e=editors[r.key],d=P.drafts[key],v=d?d.v:r.value,id=key
  if(!e)return h('div.setting',{key},h('h3',{},r.label),small('이 화면에서 바꿀 수 없는 설정입니다. '+r.help))
  // One that may differ by project begins with this project, unless a common value is in force.
  const here=r.each&&(P.ui.here?.[r.key]??(r.from===r.scope?false:true)),name=here?fromNames[r.scope+'-project']:r.scope==='project'?'프로젝트':r.scope==='pc'?'이 PC':'개인'
  const save=value=>act('settings.set',{key:r.key,value,...(here?{here:true}:{})},{id,at:key,clear:key,done:'저장했습니다.'}).then(x=>{if(x&&P?.settings[r.key]){P.settings[r.key]={...P.settings[r.key],value:x.value,from:x.from};draw()}})
  const set=x=>{if(e.now)return save(x);write(key,x,r.value);draw()}
  return h('div.setting'+(P.route.key===r.key?'.aimed':''),{key},h('div.parthead',{},h('h3',{},r.label),h('span.push'),h('span.tag',{title:'저장되는 곳'},name)),
    small(plainHelp(r)),e.field(v,set,r),problem(key),
    h('div.settingfoot',{},small('적용 중: '+fromNames[r.from]),r.each&&r.key!=='views'&&check('이 프로젝트에만',here,x=>{(P.ui.here??={})[r.key]=x;draw()}),h('span.push'),
      r.from!=='default'&&!d&&r.key!=='views'&&sure('reset:'+r.key,'되돌리기',r.from.endsWith('-project')?'공통 값으로 되돌릴까요?':'기본값으로 되돌릴까요?',()=>act('settings.set',{key:r.key,...(r.from.endsWith('-project')?{here:true}:{})},{id,at:key,done:'되돌렸습니다.'})),
      d&&button('바꾸지 않음',()=>{forget(key);draw()}),d&&button('저장',()=>save(e.clean?e.clean(d.v):d.v),{kind:'primary',busy:busy(id)})))
}
// The help of the board also tells programs the raw form, which a person does not type here.
const helps={roles:'작업을 맡는 역할입니다. 실행 방법은 실행 환경에서 정합니다.',automatic:'이 PC에서 자동 배정과 예약 실행을 켭니다. 실행 방식이 자동 배정이고 역할과 역할별 실행 방법을 정한 작업만 저절로 맡깁니다. 지금 실행은 작업 하나를 직접 골라 맡기는 것입니다.',mode:'실행 방식을 따로 정하지 않은 작업에 씁니다. 이미 있는 작업에도 적용되고, 작업에 따로 정한 값이 우선합니다. 자동 배정은 실행 환경에서 이 PC의 자동 배정도 켜야 시작합니다.',approvals:'모든 작업에 필요한 승인입니다. 과제나 작업에서는 더할 수만 있습니다.',kinds:'분류와 검색에만 씁니다.',categories:'분류와 검색에만 씁니다.',instructions:'담당에게 경로만 알려 줍니다. 한 줄에 하나씩 적습니다.',maxGroups:'보류했거나 내 확인만 남은 과제는 세지 않습니다.',limitHere:'이 프로젝트가 동시에 실행할 수입니다.',longHold:'오래 멈춘 작업을 알립니다.',escalate:'작업마다 따로 정할 수 있습니다.',executors:'역할마다 누가 어디서 실행하는지 정합니다.',speeds:'작업 속도마다 역할별로 동시에 실행할 수입니다.',awaySpeed:'자리 비움을 켜면 새 배정에 이 속도를 씁니다.',whenFull:'지금 실행을 요청할 때 처음 고르는 값입니다.',policy:'역할에 따로 정하지 않았을 때 씁니다.',quotas:'한도 그룹마다 배정에 쓸 양을 정합니다.',screen:'담당이 마우스와 화면을 써도 되는 때입니다. 프로젝트에서는 더 좁힐 수만 있습니다.',screenHours:'화면 사용을 정한 시간으로 골랐을 때 씁니다.',backupFolder:'비우면 사용자 폴더의 작업판 폴더에 둡니다.',sections:'끈 영역은 현황판에서 숨깁니다. 표시 전용을 켜면 실행 방식이 ‘현황 표시만’이고 시작 전인 작업이 다음 작업에서 빠지고 그곳에 나옵니다.',notify:'질문, 승인과 문제는 항상 알립니다.',watch:'완료되면 알림을 받을 작업입니다.',views:'작업 목록의 조건에 이름을 붙인 것입니다.',backup:'종류마다 남길 최근 개수입니다. 직접 만든 백업은 지우지 않습니다.'}
const plainHelp=r=>helps[r.key]||r.help

pages.settings={
  title:()=>'설정',
  async load(r,p){const [presets,templates,status]=await Promise.all([call('presets',{},p),call('templates',{},p),call('assign.status',{},p).catch(err=>{if(err===STALE)throw err;return null}),loadSettings(p)]);return {presets,templates,status}},
  touches:c=>c.kinds.some(k=>k==='setting'||k.startsWith('template')),
  draw(d,r){
    const all=Object.values(P.settings),f=P.ui.sets||{},quiet=!uses().automatic&&!uses().ai,changed=all.filter(x=>x.from!=='default')
    const used=a=>!(quiet&&['auto','ai'].includes(a))||f.all||r.key&&P.settings[r.key]?.area===a||all.some(x=>x.area===a&&x.from!=='default')
    const flip=(k,v)=>{P.ui.sets={...f,[k]:v};draw()}
    return [fold('presets','쓰는 방식 고르기',()=>presetPart(d),{open:r.area==='preset'}),
      h('div.toolbar',{},check('바꾼 항목만',!!f.changed,v=>flip('changed',v)),small(changed.length+'개 바꿈'),h('span.push'),quiet&&check('자동 배정과 AI 설정도 보기',!!f.all,v=>flip('all',v))),
      Object.entries(areaNames).map(([a,t])=>{
        const list=all.filter(x=>x.area===a&&(!f.changed||x.from!=='default'))
        return list.length&&(used(a)||a==='auto'&&!f.changed)?fold('area:'+a,t,()=>(used(a)?list:list.filter(x=>x.key==='automatic')).map(settingRow),{open:f.changed||P.settings[r.key]?.area===a,count:list.filter(x=>x.from!=='default').length||undefined}):null
      }),
      d&&fold('templates','업무 템플릿',()=>[d.templates.length?d.templates.map(t=>h('div.pair',{key:'tpl:'+t.id},h('span.title',{},t.name),h('span.push'),sure('tpl:'+t.id,'지우기','템플릿을 지울까요?',()=>act('template.save',{name:t.name,remove:true},{id:'tpl',done:'지웠습니다. 만든 작업은 그대로입니다.'})))):small('카드 아래의 템플릿으로 저장에서 만듭니다.')],{count:d.templates.length||undefined}),
      fold('tagsettings','태그 정리',tagPart),fold('copy','다른 프로젝트의 설정 가져오기',copyPart),fold('carry','설정을 다른 PC로 옮기기',carryPart),fold('skill','AI에게 작업판 쓰는 법 알려 주기',skillPart)]
  }
}
function presetPart(d){
  if(!d)return null
  const now=(k,v)=>JSON.stringify(P.settings[k]?.value)===JSON.stringify(v),word=(k,v)=>k==='mode'?modeNames[v]:k==='roles'?v.map(x=>x.key).join(', ')||'없음':k==='sections'?v.map(x=>sectionNames[x]).join(', '):short(v)
  return h('div.presets',{},small('처음 값의 묶음입니다. 고른 뒤에도 하나씩 바꿀 수 있고 자동 배정은 켜지 않습니다.'),d.presets.map(p=>{
    const open=P.preset===p.key,rows=Object.entries({...p.set,sections:p.sections}).filter(([k,v])=>!now(k,v))
    return h('div.preset',{key:'preset:'+p.key},h('button.row.tight',{type:'button','aria-expanded':String(open),onclick:()=>{P.preset=open?null:p.key;draw()}},h('span.main',{},h('b',{},p.name),small(p.about)),icon('down')),
      open&&h('div.box',{},rows.length?[h('dl.plain',{},rows.map(([k,v])=>[h('dt',{},P.settings[k].label),h('dd',{},small(word(k,P.settings[k].value)+' → '),word(k,v))])),h('div.actions',{},button('이 구성 적용',()=>act('preset.apply',{name:p.key},{id:'preset',done:p.name+' 구성을 적용했습니다.'}).then(r=>{if(r&&P){P.preset=null;draw()}}),{kind:'primary',busy:busy('preset')}))]:small('지금 설정과 같습니다.')))
  }))
}
function tagPart(){
  const run=()=>act('tag.rename',{tag:written('tag:old'),to:written('tag:new').trim()},{at:'tag:new',clear:['tag:old','tag:new'],done:r=>r.status==='joined'?'두 태그를 합쳤습니다.':'이름을 바꿨습니다.'}).then(()=>loadTags())
  if(!P.tags)loadTags()
  return [h('div.pair',{},pick('바꿀 태그',[['','태그 고르기'],...(P.tags||[]).map(t=>[t.name,t.name+' ('+t.count+')'])],written('tag:old'),v=>{write('tag:old',v);draw()}),input('tag:new','새 이름',{placeholder:'새 이름'}),button('바꾸기',run,{busy:!written('tag:old')||!written('tag:new').trim()})),problem('tag:new'),small('이미 있는 이름을 적으면 두 태그를 합칩니다.')]
}
function loadTags(){const p=P;p.tags??=[];call('tags',{},p).then(t=>{p.tags=t;draw()},()=>{})}
function copyPart(){
  const keys=written('copy:keys',[]),run=()=>act('settings.copy',{from:written('copy:from').trim(),keys},{at:'copy:from',clear:['copy:from','copy:keys'],done:r=>r.keys.length+'개를 가져왔습니다.'})
  return [input('copy:from','프로젝트 폴더',{placeholder:'다른 프로젝트의 폴더 경로'}),h('div.checks',{},Object.values(P.settings).filter(x=>x.scope==='project'||x.each).map(x=>check(x.label,keys.includes(x.key),on=>{write('copy:keys',on?[...keys,x.key]:keys.filter(k=>k!==x.key),[]);draw()}))),problem('copy:from'),h('div.actions',{},button('고른 설정 가져오기',run,{kind:'primary',busy:!keys.length||!written('copy:from').trim()||busy('copy:from')}))]
}
async function saveText(title,text,type='application/json'){
  if(!window.orca.files?.saveAs)return copy(text)
  try{const r=await window.orca.files.saveAs({suggestedName:title,mimeType:type,data:text});if(r.status==='saved')say('저장했습니다.')}catch{say('파일로 저장하지 못했습니다.',{kind:'error'})}
}
function carryPart(){
  const c=P.carry,take=c?.take||[],out=scope=>()=>act('settings.export',{scope},{id:'carry'}).then(r=>r&&saveText('workboard-'+scope+'.json',JSON.stringify(r,null,2)))
  const read=async file=>{let data;try{data=JSON.parse(await file.text())}catch{return say('설정 파일을 읽지 못했습니다.',{kind:'error'})}const r=await act('settings.import',{data},{id:'carry'});if(r&&P){P.carry={data,changes:r.changes,take:[]};draw()}}
  return [h('div.actions.start',{},button('이 PC 설정 내보내기',out('pc')),button('개인 설정 내보내기',out('personal')),h('label.btn.outline',{},'설정 파일 가져오기',h('input.hide',{type:'file',accept:'.json,application/json',onchange:e=>{const f=e.currentTarget.files[0];e.currentTarget.value='';if(f)read(f)}}))),
    c&&(c.changes.length?h('div.box',{},small('적용할 것만 고르세요. 적용하기 전에 지금 설정의 사본을 남깁니다.'),c.changes.map(x=>h('div.compare',{},check(x.label+(x.here?' (이 프로젝트)':''),take.includes(x.key),on=>{c.take=on?[...take,x.key]:take.filter(k=>k!==x.key);draw()},{disabled:!!x.problem}),small('지금 '+short(x.now)+' → '+short(x.next)),x.problem&&h('span.late',{},x.problem),x.missing&&h('span.late',{},'이 PC에 없는 경로: '+x.missing.join(', ')))),
      h('div.actions',{},button('닫기',()=>{P.carry=null;draw()}),button('고른 설정 적용',()=>act('settings.import',{data:c.data,take},{id:'carry',done:'적용했습니다.'}).then(r=>{if(r&&P){P.carry=null;draw()}}),{kind:'primary',busy:!take.length}))):small('지금 설정과 다른 것이 없습니다.')),
    small('로그인 정보와 자리 비움 같은 잠깐의 상태는 옮기지 않습니다.')]
}
function skillPart(){
  const where=written('skill:where','project'),run=(name,done)=>()=>act(name,{where},{id:'skill',done:r=>r.files.some(f=>f.status==='kept')?'직접 고친 파일은 그대로 두었습니다.':done})
  return [small('AI가 작업판을 찾는 짧은 안내만 설치합니다. 프로젝트 지침은 고치지 않습니다.'),h('div.pair',{},pick('설치할 곳',{project:'이 프로젝트',home:'내 모든 프로젝트'},where,v=>{write('skill:where',v,'project');draw()}),button('설치나 업데이트',run('skill.install','설치했습니다.'),{busy:busy('skill')}),sure('skill','제거','설치한 안내를 지울까요?',run('skill.remove','제거했습니다.')))]
}
