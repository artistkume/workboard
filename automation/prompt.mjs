import path from 'node:path'
import {home} from '../core/place.mjs'
import {find} from '../core/items.mjs'

const command=root=>`node "${path.join(home(),'board.mjs')}"`+(root?` --root "${root}"`:'')
const line=t=>t.replace(/\s+/g,' ').trim().slice(0,300)
// What a worker needs for this task and nothing else. Older history, the usage of commands and
// what to do in cases that did not happen are looked up when they are needed.
export function brief(b,id){
  const r=find(b,id),group=r.group_id&&b.db.get('SELECT number,title FROM items WHERE id=?',r.group_id)
  const before=b.db.all("SELECT i.number,i.title,i.summary FROM links l JOIN items i ON i.id=l.to_id WHERE l.from_id=? AND l.kind='needs' ORDER BY i.number",r.id)
  const files=b.db.all('SELECT title,location FROM attachments WHERE item_id=? AND removed_at IS NULL ORDER BY at LIMIT 20',r.id)
  const past=b.db.value('SELECT count(*) FROM runs WHERE item_id=?',r.id)>1||b.db.value('SELECT 1 FROM records WHERE item_id=? LIMIT 1',r.id)
  const about=b.settings.get('roles').find(x=>x.key===r.role)?.about,docs=b.settings.get('instructions')
  return [`[작업 #${r.number}] ${r.title}`,
    r.role&&`맡은 역할: ${r.role}${about?' - '+about:''}`,
    group&&`소속 과제: #${group.number} ${group.title}`,
    r.body&&'\n'+r.body,
    r.criteria&&'\n완료 기준\n'+r.criteria,
    before.length&&'\n선행 작업의 결과\n'+before.map(x=>`- #${x.number} ${x.title}${x.summary?': '+line(x.summary):''}`).join('\n'),
    files.length&&'\n자료\n'+files.map(x=>'- '+(x.title?x.title+': ':'')+x.location).join('\n'),
    docs.length&&'\n먼저 읽을 프로젝트 문서: '+docs.join(', '),
    past&&`\n앞선 기록이 있습니다. 이어서 하기 전에 show ${r.number}로 확인하고 이미 처리한 일을 다시 실행하지 마세요.`,
    `\n작업판: ${command(b.place.root)} <기능>. 이 작업은 이미 이 세션에 배정됐습니다.
- 끝나면 complete ${r.number} --summary "결과와 근거". 산출물은 --files로 연결합니다.
- 중요한 발견과 결정은 record, 기다릴 일은 hold, 스스로 풀 수 없으면 escalate를 씁니다. 사용법은 <기능> --help에 있습니다.`
  ].filter(Boolean).join('\n')
}
export const goOn=(r,root,why)=>`[작업 #${r.number}] ${why}\n상태를 확인하고 이어서 진행하세요. 끝났으면 complete ${r.number}, 기다려야 하면 hold ${r.number}, 풀 수 없으면 escalate ${r.number}를 실행하세요.\n${command(root)}`
const told={'question.answered':e=>`질문 ${e.data.number}의 답: ${e.text}`,'approval.decided':e=>`승인 요청 ${e.data.number}: ${{approved:'승인',rejected:'반려',held:'보류'}[e.data.decision]}${e.text?'. '+e.text:''}`,
  edited:e=>e.data.scope?'작업 내용이 바뀌었습니다. 새 내용을 확인하고 완료 여부를 다시 판단하세요: '+Object.keys(e.data.after).join(', '):null,
  late:e=>`이전 담당의 결과가 기록 ${e.data.record}에 도착했습니다. 쓸지 직접 판단하세요.`}
// What happened to this task that its worker did not do and has not been told.
export function news(b,run){
  const from=JSON.parse(run.detail).told??0
  const list=b.db.all(`SELECT id,kind,text,data,actor FROM events WHERE item_id=? AND id>? AND kind IN (${Object.keys(told).map(k=>"'"+k+"'").join(',')}) ORDER BY id`,run.item_id,from).filter(e=>e.actor!=='ai:'+run.session)
  return {upTo:list.at(-1)?.id,lines:list.map(e=>told[e.kind]({...e,data:JSON.parse(e.data)})).filter(Boolean)}
}
