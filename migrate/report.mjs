import {statusNames,recordTypes} from '../core/schema.mjs'

const names={running:'진행 중이던 작업',stopped:'결과를 확인할 작업',booking:'이전 예약',approval:'다시 받을 승인',slot:'역할을 정하지 못한 작업',kind:'뜻을 알 수 없는 종류',system:'태그로 옮기지 못한 시스템',resources:'공유 자원',emergency:'긴급 작업',until:'바뀐 대기 조건','after-main':'본편 반영을 기다리던 작업',
  'missing-dependency':'원본에 없는 선행 작업','missing-group':'원본에 없는 상위 작업','missing-file':'사라진 파일',brief:'승인 뒤 바뀐 위임문',answer:'내용을 특정하지 못한 답변',sending:'전달을 확인하지 못한 답변',decision:'확인할 결정',circle:'서로를 기다리는 작업',section:'해석하지 않은 문서 구역','done-in-doc':'문서에서 완료로 옮긴 작업',time:'등록 시각을 모르는 작업'}
const size=n=>n<1048576?Math.ceil(n/1024)+'KB':(n/1048576).toFixed(1)+'MB'
const each=(o,label)=>Object.entries(o).map(([k,n])=>(label[k]||k)+' '+n).join(', ')||'없음'
export function lines(r){
  const c=r.counts,groups=Object.groupBy(r.review,x=>x.code)
  return {
    counts:['작업 '+c.tasks+' ('+each(c.status,statusNames)+')','과제 '+c.groups,'관계 '+c.links,'실행 기록 '+c.runs,'이력 '+c.events,'기록 '+each(c.records,recordTypes),'질문 '+c.questions,'이전 승인 '+c.approvals+' (조회용)','자료 '+c.attachments+' (사본 '+c.files+'개, '+size(c.bytes)+')','예약 '+c.schedules+' (꺼짐)'],
    review:Object.entries(groups).map(([code,list])=>({name:names[code]||code,list:list.map(x=>(x.item?'#'+x.item+' ':'')+x.text)})),
    settings:Object.entries(r.settings.moved).map(([k,v])=>k+' = '+JSON.stringify(v)),left:r.settings.left
  }
}
export function markdown(r){
  const x=lines(r),list=a=>a.map(s=>'- '+s.replace(/\s*\n\s*/g,' ')).join('\n')||'- 없음'
  return ['# 작업판 이전 결과','원본: `'+r.source.file+'`\n새 자료: `'+r.target+'`\n시각: '+new Date(r.at).toISOString(),'원본은 바꾸지 않았습니다. 예약은 꺼 두었고 실행 중이던 작업은 보류했습니다.',
    '## 옮긴 것',list(x.counts),'## 확인할 것',...(x.review.length?x.review.flatMap(g=>['### '+g.name+' '+g.list.length+'개',list(g.list)]):['없음']),
    '## 설정','옮긴 설정',list(x.settings),'옮기지 않은 설정',list(x.left),...(r.settings.suggested?['이 PC에서 쓸 실행 설정은 `pc-settings.json`에 제안으로 남겼습니다. 확인한 뒤 `settings.import`로 고른 항목만 적용하세요.']:[]),
    '변환하지 않은 원본 상태와 설정은 `originals.json`에 있습니다.'].join('\n\n')+'\n'
}
export function screen(r){
  const x=lines(r)
  return ['원본: '+r.source.file,'새 자료: '+r.target,'',...x.counts,'','확인할 것 '+r.review.length+'개',...x.review.flatMap(g=>['  '+g.name+' '+g.list.length+'개',...g.list.slice(0,5).map(s=>'    '+s.replace(/\s+/g,' ').slice(0,160)),...(g.list.length>5?['    외 '+(g.list.length-5)+'개']:[])]),
    ...(x.left.length?['','옮기지 않는 설정',...x.left.map(s=>'  '+s)]:[]),
    ...(r.leftovers?.length?['','정리할 3.x 흔적',...r.leftovers.flatMap(l=>['  '+l.file,'    '+l.what])]:[])].join('\n')
}
