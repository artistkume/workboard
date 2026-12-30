# 설정

패널, 명령과 AI가 같은 표를 씁니다. 지금 값과 출처는 `settings`, 변경은 `settings.set`으로 합니다. 값을 비우면 기본값으로 돌아갑니다.

| 범위 | 저장 위치 | 뜻 |
| --- | --- | --- |
| 프로젝트 | 프로젝트 DB의 `settings` 표 | 함께 쓰는 운영 기준 |
| 이 PC | `~/.rkard-workboard/pc.json` | 이 PC에서만 쓰는 실행 환경 |
| 개인 | `~/.rkard-workboard/personal.json` | 화면 구성과 알림 |

`pc.json`과 `personal.json`은 직접 복사하고 백업할 수 있는 JSON입니다. `common`은 공통 값, `projects`의 프로젝트 id 아래는 그 프로젝트에만 적용할 값, `history`는 최근 변경 200건입니다. 프로젝트 id는 DB의 `meta` 표에 있습니다. 아래에서 "프로젝트별"이 있는 항목만 `--here`로 나눠 정할 수 있습니다. 화면 사용은 프로젝트별로 더 좁힐 수만 있습니다.

다른 PC로 옮길 때는 `settings.export --scope pc`의 결과를 `settings.import --data`로 넣어 차이를 보고, `--take`로 고른 항목만 적용합니다. 자리 비움처럼 순간의 상태는 옮기지 않습니다. 적용하기 전 사본은 `~/.rkard-workboard/copies`에 남습니다.

## 작업과 자동화

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `mode` | 기본 실행 방식 | 프로젝트 | `"manual"` | 작업에 따로 정하지 않았을 때 쓴다. manual 직접, auto 자동 배정, external 외부 자동화, board 현황 표시만 |
| `roles` | 역할 | 프로젝트 | `[]` | [{"key":"구현","about":"맡는 일"}]. 실행 방법은 PC 설정 executors에 둔다 |
| `kinds` | 작업 종류 | 프로젝트 | `[]` | 분류와 검색에만 쓴다 |
| `categories` | 과제 유형 | 프로젝트 | `[]` | 분류와 검색에만 쓴다 |
| `maxGroups` | 동시에 진행할 과제 수 | 프로젝트 | `null` | null이면 제한하지 않는다. 보류한 과제와 사용자 확인만 남은 과제는 세지 않는다 |
| `escalate` | 해결하지 못한 문제를 받을 곳 | 프로젝트 | `"user"` | user 또는 역할 이름. 작업마다 따로 정할 수 있다 |
| `instructions` | 담당에게 알려 줄 문서 | 프로젝트 | `[]` | 위임문에 경로만 넣는다. 예: ["docs/workflow.md"] |

## 승인

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `approvals` | 모든 작업에 필요한 승인 | 프로젝트 | `[]` | [{"point":"start"},{"point":"action","action":"발송"},{"point":"complete"}] |
| `approvals.viaChat` | 대화에서 들은 승인을 AI가 기록 | 프로젝트 | `false` | 켜면 작업을 배정받지 않은 AI가 사용자의 말을 인용해 승인을 기록할 수 있다 |

## 실행 환경

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `automatic` | 자동 배정 | 이 PC, 프로젝트별 | `false` | 이 PC에서 자동 배정과 예약 실행을 켠다 |
| `paused` | 자동 배정 일시 중지 | 이 PC, 프로젝트별 | `false` | 새 자동 배정만 멈춘다. 지금 실행은 계속 쓸 수 있다 |
| `executors` | 역할별 실행 방법 | 이 PC, 프로젝트별 | `{}` | {"구현":{"use":"ai","policy":"priority","models":["claude/..."],"effort":{"claude/...":"high"},"folder":"fixed","folders":["C:/..."],"max":4}}. use는 ai 또는 script |
| `speed` | 작업 속도 | 이 PC, 프로젝트별 | `"normal"` | speeds에서 역할별 실행 수를 한꺼번에 고른다 |
| `speeds` | 속도별 실행 수 | 이 PC, 프로젝트별 | `{"slow":{"*":1},"normal":{"*":2},"fast":{"*":4},"custom":{"*":1}}` | {"normal":{"구현":2,"*":1}}. *는 따로 적지 않은 역할 |
| `awaySpeed` | 자리를 비운 동안의 속도 | 이 PC | `null` | null이면 바꾸지 않는다 |
| `whenFull` | 빈자리가 없을 때 지금 실행 | 이 PC, 프로젝트별 | `"next"` | next 다음 빈자리, extra 전체 한도 안에서 추가 실행 |
| `limit` | 이 PC의 전체 동시 실행 수 | 이 PC | `8` | 모든 프로젝트를 합한 수 |
| `limitHere` | 프로젝트의 동시 실행 수 | 이 PC, 프로젝트별 | `null` | null이면 PC 전체 수만 지킨다 |
| `checkMinutes` | 작업을 맡은 세션의 생존 확인 간격 | 이 PC | `10` | 종료 알림이 오지 않을 때를 대비한다. 맡은 세션이 있을 때만 확인한다 |

## AI 모델

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `models` | 기본 모델 순서 | 이 PC, 프로젝트별 | `[]` | 역할에 모델을 적지 않았을 때 쓴다 |
| `policy` | 기본 모델 선택 정책 | 이 PC, 프로젝트별 | `"priority"` | fixed 고정, priority 순서대로, balance 여유가 많은 것 |
| `quotas` | 한도 그룹별 사용량 배분 | 이 PC | `{}` | {"claude":{"spread":true,"reserve":10,"over":"stop"}}. over는 stop 새 배정 중단, prefer 다른 모델 우선. left는 조회할 수 없는 모델의 남은 비율 |
| `resetSoon` | 초기화가 임박했다고 볼 분 | 이 PC | `60` | 우선순위 정책에서 이 시간 안이면 넘기지 않고 기다린다 |
| `accelerate` | 초기화 직전 자동 가속 | 이 PC | `false` | 초기화가 임박하고 40% 넘게 남으면 fast의 실행 수를 쓴다 |

## 화면

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `away` | 자리 비움 | 이 PC | `false` | 사용자가 직접 켜고 끈다 |
| `screen` | 화면 사용 | 이 PC, 프로젝트별 | `"allowed-only"` | never 금지, allowed-only 자리를 비웠다고 표시한 동안만, hours 정한 시간, always 항상 |
| `screenHours` | 화면을 쓸 시간 | 이 PC | `{"from":"01:00","to":"07:00"}` | screen이 hours일 때 쓴다 |
| `sections` | 현황판 순서 | 개인, 프로젝트별 | `["attention","active","next","held","groups","schedules","done"]` | 적지 않은 영역은 숨긴다. `shown`을 적으면 현황 표시만 하는 작업 중 시작 전인 것이 `next`에서 빠져 그곳에 나온다 |
| `views` | 저장한 보기 | 개인, 프로젝트별 | `[]` | [{"name":"검토할 일","filter":{"status":["held"]},"favorite":true}] |

## 알림

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `longHold` | 오래 기다린 작업을 알릴 날수 | 프로젝트 | `null` | null이면 알리지 않는다 |
| `notify` | 선택 알림 | 개인 | `{"group":false,"schedule":false,"requested":false,"system":false}` | group 과제 완료, schedule 예약 결과, requested 직접 실행한 작업 완료, system Orca 바탕화면 알림도 사용 |
| `watch` | 완료를 알릴 작업 | 개인, 프로젝트별 | `[]` | 작업 번호 |

## 백업과 진단

| 이름 | 항목 | 범위 | 기본값 | 설명 |
| --- | --- | --- | --- | --- |
| `backup` | 백업 보관 | 프로젝트 | `{"regular":7,"before":3}` | 종류마다 남길 최근 개수. 직접 만든 백업은 지우지 않는다 |
| `backupFolder` | 백업 폴더 | 이 PC, 프로젝트별 | `null` | null이면 ~/.rkard-workboard/backups |
| `diagnose` | 상세 진단 | 이 PC | `false` | 켠 동안에만 배정과 모델 선택의 판단 과정을 이력에 남긴다 |
