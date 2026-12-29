import {createBackup,exportBackup,listBackups,removeBackup,verifyBackups} from './backup.mjs'
import {restore,trial} from './restore.mjs'
import {bring,compare,recover} from './recover.mjs'
import {exportData} from './export.mjs'
import {diagnose} from './diagnose.mjs'

// Keeping, checking, bringing back and handing over the data. The types are those of
// core/operations.mjs.
const id=['s','백업 id. backup.list에서 확인한다'],file=['s','백업 폴더 경로. 내보낸 독립 백업에 쓴다']
export const operations={
  'backup.create':{help:'지금 상태를 백업한다. 직접 만든 백업은 지울 때까지 남는다',input:{name:['s','이름이나 설명'],kind:['s','manual 직접(기본), regular 정기. 변경이 없으면 생략, before 중요 변경 전']},run:createBackup},
  'backup.list':{help:'백업 목록과 마지막 검사 결과',input:{},run:listBackups},
  'backup.verify':{help:'백업이 온전한지 검사한다. 고치거나 지우지 않는다',input:{id:['s','백업 id. 비우면 전부'],full:['b','모든 파일의 내용까지 검사']},run:verifyBackups},
  'backup.trial':{help:'임시 폴더에 실제로 복원해 보고 결과를 알려 준다. 지금 자료는 그대로 둔다',input:{id,file},run:trial},
  'backup.restore':{help:'프로젝트 전체를 백업 시점으로 되돌린다. 지금 상태를 먼저 백업한다. 사용자만 할 수 있다',input:{id,file,confirm:['b','되돌린다. 없으면 검사 결과만 보여 준다'],partial:['b','일부가 손상된 백업도 남은 자료만 복원']},run:restore},
  'backup.remove':{help:'백업 하나를 지운다. 사용자만 할 수 있다',input:{id},run:removeBackup},
  'backup.export':{help:'다른 PC나 외부 보관으로 옮길 수 있는 독립 백업 폴더를 만든다',input:{id:['s','백업 id. 비우면 지금 상태'],to:['s','폴더를 만들 위치'],partial:['b','일부가 손상된 백업도 남은 자료만 내보내기']},run:exportBackup},
  'backup.compare':{help:'작업 하나를 백업의 내용과 비교한다',input:{id,file,item:['i','작업이나 과제 번호']},run:compare},
  'backup.recover':{help:'없어진 작업을 원래 번호로 되살리거나 고른 항목만 백업의 값으로 되돌린다. 사용자만 할 수 있다',input:{id,file,item:['i','작업이나 과제 번호'],take:['l','되돌릴 항목. backup.compare의 field와 part']},run:recover},
  'backup.bring':{help:'다른 프로젝트의 백업에서 작업을 골라 새 작업으로 가져온다. 승인과 실행은 가져오지 않는다. 사용자만 할 수 있다',input:{file,items:['l','가져올 번호. 비우면 목록을 보여 준다']},run:bring},
  export:{help:'작업 기록을 다른 도구에서 쓸 파일로 내보낸다. 전체 복구에는 backup.export를 쓴다',input:{format:['s','json, csv, markdown'],to:['s','저장할 폴더. 비우면 내용을 돌려준다'],items:['l','번호. 과제는 소속 작업까지. 비우면 filter나 전체'],filter:['j','list와 같은 조건'],history:['b','실행과 진행 이력. 기본 포함'],records:['b','기록, 질문과 승인. 기본 포함'],files:['b','보관한 첨부 파일 사본도 복사']},run:exportData},
  diagnose:{help:'DB, 관계, 이력, 자료, 설정과 배정되지 않는 이유를 한 번 점검한다. 아무것도 고치지 않는다',input:{deep:['b','DB와 모든 보관 자료의 내용까지']},run:diagnose}
}
