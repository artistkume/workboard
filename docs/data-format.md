# 작업판 데이터 구조

이 폴더는 프로젝트의 업무 기록이다. 작업판을 지우거나 쓰지 않아도 그대로 남으며, SQLite 도구만 있으면 직접 읽을 수 있다. 형식 버전은 2이다.

## 폴더

| 위치 | 내용 |
| --- | --- |
| `board.sqlite` | 모든 작업, 이력, 질문, 승인, 기록과 프로젝트 설정 |
| `board.sqlite-wal`, `board.sqlite-shm` | 작업판이 쓰는 동안 생기는 SQLite 파일. 최근 변경이 들어 있으므로 따로 지우거나 옮기지 않는다 |
| `attachments/` | 작업판이 보관한 자료 사본 |
| `README.md` | 이 설명서 |
| `.gitignore` | 업무 기록이 Git에 올라가지 않게 한다. 올리려면 이 파일을 고친다 |
| `before-upgrade/` | DB 형식을 바꾸기 직전의 사본. `board-v<이전 버전>-<시각>.sqlite`. 필요 없으면 지워도 된다 |

기본 위치는 `<프로젝트>/.workboard/data/`다. `<프로젝트>/.workboard/location.json`에 `{"data":"경로"}`가 있으면 그 폴더를 쓴다.

## 직접 읽기

[DB Browser for SQLite](https://sqlitebrowser.org/) 같은 도구로 `board.sqlite`를 읽기 전용으로 연다. 작업판이 켜져 있어도 읽을 수 있다. 다른 곳으로 옮겨 볼 때는 파일만 복사하지 말고 `node board.mjs backup.export --to 폴더`를 쓴다.

```sql
-- 끝나지 않은 작업
SELECT number, title, status, role FROM items WHERE type='task' AND status NOT IN ('done','canceled') ORDER BY priority DESC, number;
-- 12번 작업의 이력
SELECT datetime(e.at/1000,'unixepoch','localtime') 시각, e.actor, e.kind, e.text FROM events e JOIN items i ON i.id=e.item_id WHERE i.number=12 ORDER BY e.id;
-- 과제에 속한 작업
SELECT g.title 과제, i.number, i.title, i.status FROM items i JOIN items g ON g.id=i.group_id ORDER BY g.number, i.number;
```

직접 고치면 이력이 남지 않고 상태와 이력이 어긋날 수 있다. 변경은 작업판의 명령으로 한다.

## 공통 약속

- 시각은 1970-01-01 UTC부터 센 밀리초 정수다. `datetime(값/1000,'unixepoch','localtime')`으로 읽는다. 이름이 `_at`으로 끝나거나 `at`인 컬럼이 해당한다.
- `id`는 바뀌지 않는 식별자이고, `number`는 사람이 부르는 번호다. 작업, 과제, 기록, 질문과 승인이 번호 하나를 이어서 나눠 쓰므로 서로 겹치지 않는다.
- 예와 아니요는 1과 0이다. 비어 있는 값(NULL)은 정하지 않았거나 해당하지 않는다는 뜻이다.
- JSON이라고 적은 컬럼에는 JSON 글이 들어 있다. `json_extract`로 읽는다.
- 실행한 쪽(`actor`, `created_by`, `author` 등)은 `user` 사용자, `ai:세션` AI, `external:이름` 외부 프로그램, `automation` 자동 배정, `migration` 3.x 이전 도구다.
- `events`와 `records`는 추가만 할 수 있고 고치거나 지울 수 없다. `approvals`는 지울 수 없고 요청한 내용과 결정을 바꿀 수 없다. DB의 트리거가 막는다.

## 관계 요약

- `items.group_id` → 소속 과제인 `items.id`
- `links` → 작업과 작업 사이의 선행, 관련, 후속
- `runs`, `events`, `records`, `questions`, `approvals`, `attachments`의 `item_id` → 해당 작업이나 과제
- `item_tags` → `items`와 `tags`, `record_items` → `records`와 `items`
- `occurrences.schedule_id` → `schedules.id`

## 테이블

### `meta`

DB 자체의 정보. 한 줄에 값 하나다.

| 컬럼 | 뜻 |
| --- | --- |
| `key` | `project` 프로젝트 식별자, `created` 만든 시각, `sequence` 마지막으로 쓴 번호 |
| `value` | 값 |

### `settings`

프로젝트 공통 설정 가운데 기본값과 다르게 정한 것. PC별 실행 설정과 개인 설정은 여기에 없고 `~/.rkard-workboard/pc.json`과 `personal.json`에 있다.

| 컬럼 | 뜻 |
| --- | --- |
| `key` | 설정 이름. 예: `mode`, `roles`, `approvals`, `backup` |
| `value` | JSON 값. 항목별 뜻은 `node board.mjs settings`가 보여 준다 |

### `items`

작업과 과제. 과제는 여러 작업을 묶는다.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `number` | 번호 |
| `type` | `task` 작업, `group` 과제 |
| `title` | 제목 |
| `body` | 목적과 범위 |
| `criteria` | 완료 기준 |
| `status` | `waiting` 시작 전, `active` 진행, `held` 보류, `done` 완료, `canceled` 취소 |
| `priority` | 우선순위. -2부터 2까지이고 큰 수가 먼저다 |
| `category` | 작업 종류나 과제 유형 |
| `group_id` | 소속 과제. 과제에는 없다 |
| `completion` | 과제의 완료 방식. `auto` 작업이 다 끝나면, `explicit` 직접. 작업에는 없다 |
| `role` | 맡을 역할 |
| `mode` | 실행 방식. `manual` 직접, `auto` 자동 배정, `external` 외부 자동화, `board` 현황 표시만. 비어 있으면 과제, 프로젝트 순으로 따른다 |
| `effort` | 이 작업에 정한 AI 추론 강도 |
| `escalate` | 해결하지 못한 문제를 받을 곳. `user` 또는 역할 |
| `needs_screen` | 화면을 써야 하면 1 |
| `approvals` | JSON. 이 작업에 필요한 승인 조건. `[{"point":"start"}]`. 실제 승인 기록은 `approvals` 테이블에 있다 |
| `hold_reason` | 보류 사유 |
| `resume_on` | 보류를 푸는 조건. `manual` 사용자가 재개, `ready` 선행과 답과 승인이 갖춰지면, `time` 정한 시각, `event` 외부 조건 |
| `resume_at` | 다시 시작할 시각 |
| `requested_at` | 지금 실행을 요청한 시각 |
| `request` | 지금 실행 요청. `next` 다음 빈자리, `extra` 한도 안에서 추가 |
| `due_at` | 기한 |
| `summary` | 완료 요약이나 취소 사유 |
| `ack` | 완료 뒤 사용자의 확인 표시를 쓰면 1 |
| `acked_at` | 사용자가 결과를 확인한 시각 |
| `source` | 외부에서 온 작업의 출처 |
| `source_key` | 출처에서 쓰는 식별자 |
| `created_by` | 등록한 쪽 |
| `created_at` | 등록 시각 |
| `updated_at` | 마지막 변경 시각 |
| `started_at` | 처음 시작한 시각 |
| `finished_at` | 완료나 취소 시각 |
| `version` | 바뀔 때마다 커지는 수. 동시 편집을 가려낸다 |
| `extra` | JSON. 프로젝트가 덧붙인 속성. 다른 프로젝트에서 가져온 작업은 `imported`에 원래 프로젝트와 번호가 있다 |

### `links`

작업 사이의 관계. `from_id`가 `to_id`에 대해 갖는 관계로 읽는다.

| 컬럼 | 뜻 |
| --- | --- |
| `from_id` | 관계를 가진 작업 |
| `to_id` | 상대 작업 |
| `kind` | `needs` 선행. 상대가 완료돼야 시작한다. `related` 관련, `follows` 상대의 후속 작업 |

### `tags`

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `name` | 태그 이름. 대소문자를 구분하지 않는다 |

### `item_tags`

| 컬럼 | 뜻 |
| --- | --- |
| `item_id` | 작업이나 과제 |
| `tag_id` | 태그 |

### `runs`

담당 하나가 작업 하나를 맡은 기록. 끝나지 않은 줄은 작업마다 하나뿐이다.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `item_id` | 맡은 작업 |
| `status` | `starting` 여는 중, `running` 실행 중, `waiting` 맡은 채 기다림, `ended` 끝남 |
| `executor` | 실행 주체. 예: `user`, `script`, AI 도구 이름 |
| `session` | AI 세션 식별자 |
| `model` | 사용한 모델 |
| `effort` | 추론 강도 |
| `role` | 맡은 역할 |
| `slot` | 쓰고 있는 실행 자리 번호. 기다리거나 끝나면 비어 있다 |
| `folder` | 작업 폴더 |
| `host` | 실행한 PC 이름. 직접 연 세션은 Orca에서 확인된 뒤에 적힌다 |
| `origin` | 시작한 방법. `auto` 자동 배정, `now` 지금 실행, `manual` 직접, `external` 외부 자동화 |
| `reason` | 이 담당이나 모델을 고른 까닭 |
| `outcome` | 끝난 결과. `done` 완료, `canceled` 취소, `handed_over` 인계, `lost` 소식이 끊김, `failed` 실패, `returned` 반납 |
| `nudges` | 응답 없이 이어서 하라고 알린 횟수 |
| `started_at` | 맡은 시각 |
| `ended_at` | 끝난 시각 |
| `detail` | JSON. 실행 도구별 세부 정보 |

### `events`

모든 변경의 이력. 상태 변경과 이력은 함께 저장된다. 가장 큰 `id`가 변경 번호다. 지금 상태는 `items`에 있으므로 이력을 되짚어 계산할 필요가 없다.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 순서대로 커지는 번호. 되돌린 뒤에도 다시 쓰지 않아 중간이 빌 수 있다 |
| `at` | 일어난 시각 |
| `item_id` | 관련 작업. 프로젝트 전체의 일이면 비어 있다 |
| `run_id` | 관련 실행 |
| `actor` | 실행한 쪽 |
| `kind` | 일의 종류. 아래 표 |
| `text` | 사람이 읽을 설명이나 사유 |
| `data` | JSON. 종류별 세부 값 |
| `key` | 같은 요청을 두 번 처리하지 않게 하는 이름 |

| `kind` 값 | 뜻 |
| --- | --- |
| `created`, `edited`, `imported`, `migrated` | 등록, 편집(`data.before`, `data.after`), 다른 프로젝트에서 가져옴, 3.x에서 이전함 |
| `status` | 상태 변경. `data.from`에서 `data.to`로 |
| `linked`, `unlinked`, `tagged`, `tag.renamed` | 관계와 태그 |
| `acked`, `late`, `synced` | 결과 확인, 이전 담당의 뒤늦은 결과, 외부에서 받은 설명 |
| `resume.asked`, `run.asked`, `run.unasked` | 재개 요청, 지금 실행 요청과 철회 |
| `run.started`, `run.attached`, `run.waiting`, `run.resumed`, `run.nudged`, `run.ended` | 담당의 시작, 세션 연결, 대기, 재개, 알림, 종료(`data.outcome`) |
| `record` | 기록 추가. 내용은 `records`에서 `data.number`로 찾는다 |
| `question.asked`, `question.answered`, `question.withdrawn`, `question.arranged`, `problem` | 질문, 답변, 철회, 순서와 보관, 문제 알림 |
| `approval.requested`, `approval.decided`, `approval.used`, `approval.result`, `approval.replaced` | 승인 요청, 결정, 사용, 실행 결과, 무효가 됨 |
| `attached`, `detached`, `relinked` | 자료 연결, 해제, 새 위치 |
| `template.saved`, `template.removed` | 업무 템플릿 |
| `schedule.added`, `schedule.changed`, `schedule.stopped`, `schedule.ran`, `schedule.result`, `schedule.missed`, `schedule.skipped`, `schedule.settled` | 예약의 추가, 변경, 중지, 실행, 결과, 놓침, 건너뜀, 놓친 회차 처리 |
| `setting` | 설정 변경. `text`가 설정 이름 |
| `restored` | 백업으로 되돌림. `data.backup` 되돌린 백업, `data.before` 직전 상태의 백업 |
| `recovered` | 작업 하나를 백업에서 복구함. `data.taken` 복구한 항목 |
| `diagnosis`, `reminded` | 상세 진단 기록, 알림 |

### `records`

결정, 발견, 인계처럼 다음 담당이 알아야 할 기록. 고치지 않고 새 기록으로 대체한다.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `number` | 번호 |
| `type` | `decision` 결정, `change` 변경, `finding` 발견, `cause` 원인, `fix` 해결, `warning` 주의사항, `handover` 인계, `result` 결과, `memo` 메모 |
| `item_id` | 주된 작업. 비어 있으면 프로젝트 기록 |
| `run_id` | 남긴 실행 |
| `title` | 제목 |
| `body` | 내용 |
| `author` | 남긴 쪽 |
| `at` | 남긴 시각 |
| `replaces` | 이 기록이 대체한 앞선 기록. 다른 기록이 가리키지 않는 것이 최신이다 |
| `key` | 같은 요청을 두 번 처리하지 않게 하는 이름 |
| `extra` | JSON. 덧붙인 속성 |

### `record_items`

기록 하나가 여러 작업과 관련될 때 주된 작업 말고 나머지를 적는다.

| 컬럼 | 뜻 |
| --- | --- |
| `record_id` | 기록 |
| `item_id` | 함께 관련된 작업 |

### `questions`

사용자나 다른 담당에게 물은 것과 답. 답은 실행 승인이 아니다.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `number` | 번호 |
| `kind` | `question` 질문, `problem` 작업판이 알리는 문제 |
| `item_id` | 관련 작업 |
| `title` | 질문 |
| `body` | 설명 |
| `choices` | JSON. 선택지 글의 목록 |
| `recommend` | 추천 선택지. 1부터 센다 |
| `why` | 추천 이유 |
| `required` | 답이 있어야 작업을 이어 갈 수 있으면 1 |
| `priority` | 보여 줄 순서. 큰 수가 먼저다 |
| `archived` | 보관해 두었으면 1 |
| `status` | `open` 답을 기다림, `answered` 답함, `withdrawn` 거둠 |
| `choice` | 고른 선택지. 1부터 센다 |
| `answer` | 답 |
| `asked_by` | 물은 쪽 |
| `asked_at` | 물은 시각 |
| `answered_by` | 답한 쪽 |
| `answered_at` | 답한 시각 |
| `key` | 같은 질문을 두 번 등록하지 않게 하는 이름 |

### `approvals`

승인 요청과 결정. 승인 하나는 행위, 대상과 내용이 같은 실행 한 번에만 쓴다.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `number` | 번호 |
| `item_id` | 관련 작업 |
| `point` | 필요한 때. `start` 착수, `action` 특정 행위, `complete` 완료 |
| `action` | 행위 이름. 예: 발송 |
| `target` | 대상 |
| `content` | 승인받을 내용 전체 |
| `digest` | 시점, 행위, 대상과 내용을 합친 SHA-256. 내용이 바뀌었는지 가려낸다 |
| `why` | 요청한 이유 |
| `status` | `pending` 기다림, `held` 보류, `approved` 승인, `rejected` 반려, `replaced` 무효. 내용이 바뀌었거나 백업에서 되돌린 요청이며 전에 내린 결정은 `decided_by`에 남는다 |
| `requested_by` | 요청한 쪽 |
| `requested_at` | 요청 시각 |
| `decided_by` | 결정한 쪽. `user via ai:세션`은 대화에서 들은 말을 AI가 적은 것이다 |
| `decided_at` | 결정 시각 |
| `note` | 의견 |
| `used_at` | 실행에 쓴 시각 |
| `used_by` | 쓴 쪽 |
| `used_key` | 어느 실행인지 가려내는 이름 |
| `result` | 실행 결과 |

### `attachments`

작업, 기록, 질문이나 승인에 연결한 자료.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `item_id` | 연결한 작업 |
| `record_id` | 연결한 기록 |
| `question_id` | 연결한 질문 |
| `approval_id` | 연결한 승인 요청 |
| `purpose` | `reference` 참고 자료, `result` 결과 |
| `kind` | `image` 그림, `document` 문서, `file` 파일, `link` 웹 주소, `commit` Git 커밋, `log` 로그 |
| `title` | 이름 |
| `location` | 원본의 위치. 프로젝트 안이면 프로젝트 폴더 기준 경로, 밖이면 전체 경로, 또는 주소나 커밋 |
| `repo` | 커밋이 있는 저장소 |
| `stored` | 보관한 사본의 `attachments/` 안 파일 이름. 비어 있으면 원본만 연결했다 |
| `hash` | 보관한 내용의 SHA-256 |
| `size` | 크기(바이트) |
| `added_by` | 연결한 쪽 |
| `at` | 연결 시각 |
| `removed_at` | 연결을 푼 시각. 이력을 위해 줄과 사본은 남는다 |

### `templates`

반복 업무의 기본값.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `name` | 이름 |
| `data` | JSON. 작업을 등록할 때 채울 항목 |
| `updated_at` | 마지막 변경 시각 |

### `schedules`

정한 시각에 할 일.

| 컬럼 | 뜻 |
| --- | --- |
| `id` | 식별자 |
| `name` | 이름 |
| `job` | `task` 작업 실행, `backup` 정기 백업, `verify` 백업 검사, `command` 작업을 만들지 않고 명령 실행 |
| `item_id` | 시각에 실행할 기존 작업. 비어 있으면 `template`으로 새 작업을 만든다 |
| `template` | JSON. 만들 작업의 내용. `command`는 명령을 정한 역할 `{"role":"점검"}` |
| `rule` | JSON. `{"at":"2026-01-31T09:00"}` 한 번, `{"every":분}` 간격, `{"time":"09:00","days":[1]}` 요일(일요일이 0), `{"time":"09:00","date":1}` 날짜. 실행하는 PC의 시계를 따른다 |
| `missed` | PC가 꺼져 놓쳤을 때. `skip` 건너뜀, `latest` 최근 한 번, `all` 모두, `ask` 사용자에게 물음 |
| `enabled` | 켜져 있으면 1 |
| `host` | 실행할 PC. 비어 있으면 자동 배정을 켠 PC |
| `next_at` | 다음 시각 |
| `created_by` | 만든 쪽 |
| `created_at` | 만든 시각 |
| `updated_at` | 마지막 변경 시각 |

### `occurrences`

예약의 회차. 같은 회차는 한 번만 실행된다. `command`의 회차는 예약마다 최근 100개쯤만 남는다. `events`에는 `command`의 첫 결과와 성공, 실패가 바뀐 때만 `schedule.result`로 남는다.

| 컬럼 | 뜻 |
| --- | --- |
| `schedule_id` | 예약 |
| `due_at` | 정한 시각 |
| `status` | `started` 시작함, `done` 마침, `failed` 실패, `skipped` 건너뜀, `ask` 실행할지 사용자를 기다림 |
| `item_id` | 이 회차에 만든 작업 |
| `at` | 시작하거나 건너뛴 시각. 형식 버전 1에서 끝난 백업은 끝난 시각 |
| `note` | 설명 |
| `ended_at` | 백업, 백업 검사나 명령이 끝난 시각. 작업의 끝은 `items`에 있다 |
| `detail` | JSON. 백업, 백업 검사나 명령을 실행한 프로세스 `pid`, PC `host`. 명령은 제한 시간 `timeout`(분), 출력 파일 `log` |

## `attachments/` 폴더

파일 이름은 `<내용의 SHA-256>.<확장자>`다. 내용이 같은 파일은 한 번만 보관한다. 원래 이름과 연결한 작업은 `attachments` 테이블에서 찾는다.

```sql
SELECT i.number, a.title, a.location, a.stored FROM attachments a JOIN items i ON i.id=a.item_id WHERE a.stored IS NOT NULL AND a.removed_at IS NULL;
```

원본만 연결한 파일, 웹 문서와 커밋은 이 폴더에 없다. 그 원본은 각자 있는 곳에서 백업한다.

## 백업

백업은 이 폴더 밖에 둔다. 위치는 PC 설정 `backupFolder`이고 정하지 않으면 `~/.rkard-workboard/backups/`다.

```text
<백업 폴더>/<프로젝트 식별자>/
  20260131-090000-regular-1a2b3c4d/   시점 하나
    board.sqlite      DB 전체 사본
    settings.json     그때의 프로젝트 설정. 사람이 읽기 위한 것이고 복원에는 DB의 값을 쓴다
    manifest.json     만든 시각, 종류, 건수, DB의 해시와 필요한 자료 목록
    check.json        마지막 검사 시각, 결과와 문제
    README.md         이 설명서
  objects/            첨부 자료. 이름은 내용의 SHA-256이고 모든 시점이 함께 쓴다
  lock.sqlite         백업 두 개가 동시에 정리하지 않게 하는 잠금. 내용은 없다
```

- 종류는 `manual` 직접 만든 백업, `regular` 정기 백업, `before` 중요 변경 전 백업이다. `manual`은 지울 때까지 남고 나머지는 종류마다 프로젝트 설정 `backup`의 개수만큼 남는다. 손상된 백업은 자동으로 지우지 않는다.
- 검사 결과는 `basic` 기본 검사 통과, `full` 모든 내용까지 통과, `partial` 일부 손상, `broken` 복원 불가다. `manifest.json`의 자료에 `missing`이 있으면 백업할 때 이미 없던 자료다.
- 시점 폴더 하나만 옮기면 첨부 자료가 빠진다. 외부로 옮길 때는 프로젝트 식별자 폴더 전체를 복사하거나 `backup.export`로 독립 백업을 만든다. 독립 백업은 `objects/` 대신 자기 `attachments/`를 가지며 `backup.restore --file 폴더`로 복원한다.
- 백업에는 업무 기록과 자료가 그대로 들어 있다. 원본과 같은 수준으로 보호한다. PC 설정, 개인 설정과 인증 정보는 넣지 않는다.
- DB 형식을 올리기 직전의 사본은 백업 폴더가 아니라 이 폴더의 `before-upgrade/`에 생긴다. 검사와 자동 정리의 대상이 아니다.

### 복원하면 달라지는 것

복원은 DB의 모든 줄을 백업의 줄로 한 번에 바꾼다. 도중에 꺼지면 이전 상태가 그대로 남는다. 과거의 상태가 저절로 다시 움직이지 않도록 다음을 함께 바꾼다.

- 끝나지 않은 실행은 `lost`로 끝내고 진행 중이던 작업은 사용자가 재개할 보류로 둔다.
- 켜져 있던 예약과 지금 실행 요청을 끈다.
- 아직 쓰지 않은 승인과 기다리던 요청은 `replaced`로 바꾼다. 이미 끝난 작업의 착수와 완료 승인은 기록 그대로 둔다.
- 이 PC에서 자동 배정이 켜져 있으면 이 프로젝트의 배정을 일시 중지한다.
- 번호와 `events.id`는 되돌리지 않고 이어 간다. 되돌린 뒤 등록한 작업이 사라진 작업의 번호를 다시 쓰지 않는다.
