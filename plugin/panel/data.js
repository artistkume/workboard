'use strict'
// Backups, handing the records to other tools, and looking for faults. All of it runs on request.
const exportItems=items=>go({view:'data',items})
const inventory=c=>c?'작업 '+c.tasks+', 과제 '+c.groups+', 기록 '+c.records:''
pages.data={
  title:()=>'백업과 내보내기',
  load:(r,p)=>call('backup.list',{},p),
  touches:()=>false,
  draw(d,r){
    const id='backup',again=x=>{if(x&&P)load();return x}
    const f=P.ui.list.filter||{},what=r.items?'items':written('export:what','all')
    const to=written('export:to',P.root?P.root.replace(/[\\/]$/,'')+'\\export':''),format=written('export:format','json'),withFiles=written('export:files',false)
    const send=()=>act('export',{format,to,...(r.items?{items:r.items}:what==='list'&&Object.keys(f).length?{filter:query(f)}:{}),...(withFiles?{files:true}:{})},{id:'export',at:'export'}).then(x=>{if(x&&P){P.exported=x;draw()}})
    return [section('backup','백업',d?.backups.length,[
        h('div.pair',{},input('backup:name','백업 이름',{placeholder:'이름이나 설명 (선택)',onenter:()=>make()}),button('지금 백업',()=>make(),{kind:'primary',busy:busy(id)})),problem('backup'),
        d&&(d.backups.length?d.backups.map(backupRow):h('p.empty',{},'아직 백업이 없습니다.')),
        d?.folder&&small('위치: '+d.folder),
        h('div.actions.start',{},d?.backups.length>0&&button('모두 검사',()=>act('backup.verify',{full:true},{id,at:'backup',done:x=>x.ok?'모두 온전합니다.':'문제가 있는 백업이 있습니다.'}).then(again),{busy:busy(id)}),button('정기 백업 예약',()=>go({view:'schedules',id:'new',job:'backup'}))),
        d&&d.backups.length>0&&fold('recover','작업 하나만 되살리기',()=>recoverPart(d.backups)),d&&fold('standalone','독립 백업 만들기',()=>standalonePart(d.backups)),fold('bring','다른 프로젝트의 작업 가져오기',bringPart)]),
      section('export','내보내기',null,h('div.box',{},
        line('무엇을',r.items?h('span',{},r.items.map(n=>'#'+n).join(', ')):pick('내보낼 것',{all:'프로젝트 전체',list:'작업 목록의 지금 조건'},what,v=>{write('export:what',v,'all');draw()})),
        line('형식',pick('형식',{json:'JSON (다른 도구에서 처리)',csv:'CSV (표와 분석)',markdown:'Markdown (읽고 인계)'},format,v=>{write('export:format',v,'json');draw()})),
        line('저장할 폴더',h('input',{type:'text',key:'f:export:to','aria-label':'저장할 폴더',value:to,oninput:e=>write('export:to',e.currentTarget.value)})),
        check('보관한 첨부 파일도 복사',withFiles,v=>{write('export:files',v,false);draw()}),problem('export'),
        P.exported&&h('div.done',{role:'status'},'작업 '+P.exported.items+'개를 저장했습니다.',small((P.exported.files||[]).join('\n'))),
        h('div.actions',{},small('전체 복구에는 백업을 씁니다.'),h('span.push'),button('내보내기',send,{kind:'primary',busy:busy('export')||!to})))),
      section('diagnose','진단',null,[h('div.actions.start',{},button('빠른 점검',()=>look(false),{busy:busy('diagnose')}),button('모든 자료까지 점검',()=>look(true),{busy:busy('diagnose')}),small('확인만 하고 고치지 않습니다.')),P.found&&foundView(P.found)])]
    function make(){return act('backup.create',{name:written('backup:name')},{id,at:'backup',clear:'backup:name',done:'백업했습니다.'}).then(again)}
    function look(deep){act('diagnose',{deep},{id:'diagnose'}).then(x=>{if(x&&P){P.found=x;draw()}})}
  }
}
const foundView=x=>h('div.box',{role:'status'},h('strong',{},x.problems.length?'확인한 내용 '+x.problems.length+'개':'문제를 찾지 못했습니다.'),x.problems.map(p=>h('div.found',{},h('span.glyph'+(p.level==='error'?'.need':''),{},icon(p.level==='info'?'clock':'alert',{error:'오류',warn:'주의',info:'참고'}[p.level])),h('div',{},p.text,p.fix&&small(p.fix),p.items?.length>0&&h('div.pair',{},p.items.slice(0,10).map(n=>h('button.inline',{type:'button',onclick:()=>go({view:'card',item:n})},'#'+n)))))))
function backupRow(b){
  const key='backup:'+b.id,bad=['partial','broken'].includes(b.state),c=P.restore?.id===b.id&&P.restore,run=(name,given,done)=>()=>act(name,{id:b.id,...given},{id:key,at:key,done}).then(x=>{if(x&&P)load();return x})
  return h('div.backup',{key},h('div.eventline',{},h('b',{},b.name||b.kindName),b.at&&h('time',{},when(b.at))),
    h('div.meta',{},h('span'+(bad?'.late':''),{},b.stateName),b.name&&h('span',{},b.kindName),h('span',{},inventory(b.counts)),b.size&&h('span',{},sizeText(b.size+(b.filesSize||0)))),
    b.missing?.length>0&&small('빠진 첨부 자료 '+b.missing.length+'개'),b.problems?.map(p=>h('span.late',{},p.text||String(p))),problem(key),
    c?h('div.why.need',{role:'alert'},h('strong',{},when(c.at)+' 상태로 되돌립니다'),h('p',{},'지금 상태를 먼저 백업합니다. 그 뒤의 변경 '+c.after+'건은 화면에서 빠집니다.'),h('p',{},'되돌린 뒤에는 진행 중이던 작업은 보류, 예약은 꺼짐, 쓰지 않은 승인은 무효가 됩니다.'),h('p',{},inventory(c.counts)),c.state==='partial'&&h('p.late',{},'일부가 손상되어 남은 자료만 복원합니다.'),
        h('div.actions',{},button('그만두기',()=>{P.restore=null;draw()}),button('되돌리기',()=>run('backup.restore',{confirm:true,...(c.state==='partial'?{partial:true}:{})},x=>x.message)().then(x=>{if(x&&P){P.restore=null;open()}}),{kind:'danger',busy:busy(key)}))):
      h('div.actions.start',{},button('검사',run('backup.verify',{full:true},x=>x.ok?'온전합니다.':'문제가 있습니다.'),{busy:busy(key)}),button('복원 시험',run('backup.trial',{},x=>x.status==='passed'?'임시 폴더에서 정상으로 복원됐습니다.':'복원 시험에 실패했습니다: '+x.problems.join(' ')),{busy:busy(key)}),
        b.state!=='broken'&&button('복원',()=>act('backup.restore',{id:b.id},{id:key,at:key}).then(x=>{if(x&&P){P.restore={...x,id:b.id};draw()}}),{busy:busy(key)}),sure(key,'삭제','이 백업을 지울까요?',run('backup.remove',{},'백업을 지웠습니다.'))))
}

const partNames={tags:'태그',links:'관계',history:'실행과 이력',records:'기록',questions:'질문',asked:'승인 기록',files:'자료'}
const pointInTime=b=>(b.at?when(b.at):b.id)+' '+(b.name||b.kindName)
// One task beside what a backup has of it. Only what is chosen is taken from the backup.
function recoverPart(all){
  const key='recover:item',list=all.filter(b=>b.state!=='broken'),id=list.some(b=>b.id===written('recover:id'))?written('recover:id'):list[0]?.id,c=P.compared,take=c?.take||[]
  if(!list.length)return small('읽을 수 있는 백업이 없습니다.')
  const look=()=>act('backup.compare',{id,item:written(key).trim()},{id:'recover',at:key}).then(r=>{if(r&&P){P.compared={...r,id,take:[]};draw()}})
  const flip=k=>on=>{c.take=on?[...take,k]:take.filter(x=>x!==k);draw()}
  const run=given=>act('backup.recover',{id:c.id,item:c.number,...given},{id:'recover',at:key,done:r=>['되살렸습니다.',r.skipped?.length&&'잇지 못한 관계 '+r.skipped.length+'개',r.missing?.length&&'백업에도 없는 자료 '+r.missing.length+'개'].filter(Boolean).join(' ')}).then(r=>{if(r&&P){P.compared=null;go({view:'card',item:r.number})}})
  return [h('div.pair',{},pick('비교할 백업',list.map(b=>[b.id,pointInTime(b)]),id,v=>{write('recover:id',v);P.compared=null;draw()}),input(key,'비교할 작업 번호',{placeholder:'#번호',onenter:look,size:7}),button('비교',look,{busy:!written(key).trim()||busy('recover')})),problem(key),
    c&&h('div.box',{role:'status'},h('strong',{},'#'+c.number+' '+c.title),
      c.status==='same'?small('백업의 내용이 지금과 같습니다.'):c.status==='missing'?[h('p',{},'지금은 없는 작업입니다. 백업에는 '+statusNames[c.item.status]+' 상태로 있습니다.'),c.item.body&&prose(c.item.body),small('끝나지 않은 작업은 보류로 돌아와 저절로 시작하지 않습니다.'),h('div.actions',{},button('되살리기',()=>run({}),{kind:'primary',busy:busy('recover')}))]:
        [small('고르지 않은 항목은 지금 값을 유지합니다.'),c.fields.map(f=>h('div.compare',{key:'cmp:'+f.field},check(fieldNames[f.field]||f.field,take.includes(f.field),flip(f.field)),h('div.sides',{},h('div',{},h('b',{},'지금'),h('div.sideText',{},fieldText(f.field,f.current))),h('div',{},h('b',{},'백업'),h('div.sideText',{},fieldText(f.field,f.backup)))))),
          c.missing.map(m=>h('div.compare',{key:'cmp:'+m.part},check('없어진 '+(partNames[m.part]||m.label)+' '+m.count+'개 되살리기',take.includes(m.part),flip(m.part)))),
          c.state.some(s=>s.field==='status')&&small('상태는 되돌리지 않습니다. 백업에서는 '+statusNames[c.state.find(s=>s.field==='status').backup]+' 상태였습니다.'),
          h('div.actions',{},button('고른 항목 되돌리기',()=>run({take}),{kind:'primary',busy:!take.length||busy('recover')}))])]
}
function standalonePart(all){
  const key='standalone:to',id=written('standalone:id'),b=all.find(x=>x.id===id),partial=written('standalone:partial',false)
  const run=()=>act('backup.export',{...(b?{id}:{}),to:written(key).trim(),...(b?.state==='partial'&&partial?{partial:true}:{})},{id:'standalone',at:key}).then(r=>{if(r&&P){P.standalone=r;draw()}})
  return [small('첨부 자료까지 한 폴더에 담아 다른 PC나 외부 보관소로 옮길 수 있습니다.'),line('시점',pick('내보낼 시점',[['','지금 상태'],...all.filter(x=>x.state!=='broken').map(x=>[x.id,pointInTime(x)])],b?id:'',v=>{write('standalone:id',v);draw()})),
    line('만들 위치',input(key,'독립 백업을 만들 위치',{placeholder:'폴더 경로',onenter:run})),b?.state==='partial'&&check('손상된 부분을 빼고 만들기',partial,v=>{write('standalone:partial',v,false);draw()}),problem(key),
    P.standalone&&h('div.done',{role:'status'},'검사를 마친 독립 백업을 만들었습니다.',small(P.standalone.folder),P.standalone.missing?.length>0&&small('빠진 첨부 자료 '+P.standalone.missing.length+'개')),
    h('div.actions',{},button('만들기',run,{kind:'primary',busy:!written(key).trim()||busy('standalone')}))]
}
function bringPart(){
  const key='bring:file',c=P.bring,take=c?.take||[],look=()=>{const file=written(key).trim();return act('backup.bring',{file},{id:'bring',at:key}).then(r=>{if(r&&P){P.bring={...r,file,take:[]};draw()}})}
  const run=()=>act('backup.bring',{file:c.file,items:take},{id:'bring',at:key,clear:key}).then(r=>{if(r&&P){P.bring={made:r.items};draw()}})
  return [small('그 프로젝트에서 만든 독립 백업의 폴더를 적으세요. 새 작업으로 들어오고 승인과 실행은 가져오지 않습니다.'),h('div.pair',{},input(key,'다른 프로젝트의 독립 백업 폴더',{placeholder:'독립 백업 폴더',onenter:look}),button('목록 보기',look,{busy:!written(key).trim()||busy('bring')})),problem(key),
    c?.made&&h('div.done',{role:'status'},'가져온 작업',h('div.pair',{},c.made.slice(0,30).map(m=>h('button.inline',{type:'button',onclick:()=>go({view:'card',item:m.number})},'#'+m.number+(m.status==='already'?' (이미 있음)':''))),c.made.length>30&&small('외 '+(c.made.length-30)+'개'))),
    c?.items&&!c.made&&h('div.box',{},h('strong',{},c.project),c.items.length?[small('과제를 고르면 소속 작업도 함께 옵니다.'+(c.total>c.items.length?' 최근 '+c.items.length+'개만 보입니다.':'')),
      h('div.checks.tall.long',{tabindex:0,role:'group','aria-label':'가져올 작업'},c.items.map(i=>check('#'+i.number+' '+i.title+' ('+(i.type==='group'?'과제, ':'')+statusNames[i.status]+(i.group_number?', #'+i.group_number+' 소속':'')+')',take.includes(i.number),on=>{c.take=on?[...take,i.number]:take.filter(n=>n!==i.number);draw()}))),
      h('div.actions',{},button(take.length+'개 가져오기',run,{kind:'primary',busy:!take.length||busy('bring')}))]:small('가져올 작업이 없습니다.'))]
}
