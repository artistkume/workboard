# API 4.1

패널, 명령과 외부 프로그램이 같은 기능을 같은 이름으로 부릅니다. 기능마다의 입력은 `node board.mjs <기능> --help`에 있습니다. 실행본과 함께 바뀌므로 여기에 옮겨 적지 않습니다.

## 부르는 방법

명령은 옵션이나 JSON으로 입력을 받고 JSON을 출력합니다.

```
node ~/.rkard-workboard/board.mjs add "보고서 보내기" --role 자동화 --mode auto
echo {"item":12,"summary":"끝"} | node ~/.rkard-workboard/board.mjs complete --input -
```

Node 프로그램은 모듈을 바로 씁니다.

```js
import {openBoard,call,actorOf} from '<플러그인 폴더>/api.mjs'
const board=openBoard('C:/work/project'),me=actorOf('external','report-bot')
await call(board,'add',{title:'보고서',key:'report-2026-01-31'},me)
board.close()
```

## 부르는 쪽

| 종류 | 누구 | 할 수 있는 일 |
| --- | --- | --- |
| `user` | 패널, 터미널에서 직접 실행한 명령 | 모두 |
| `ai:<세션>` | AI 세션. 환경변수로 알아낸다 | 등록과 기록, 자기가 맡은 작업의 상태 변경. 승인, 지금 실행, 다시 열기는 할 수 없다 |
| `external:<이름>` | `--as external:이름` | 등록, `sync`, 자기가 맡은 작업의 상태 변경, 승인 사용 |
| `automation` | 작업판의 배정기 | 배정과 재개 |

승인 기록과 권한은 서로 믿는 프로그램 사이의 실수를 막습니다. 같은 PC 계정의 프로그램이 DB를 직접 고치는 것까지 막지는 못합니다.

## 응답

성공하면 기능에 맞는 JSON을 줍니다. 상태를 바꾸는 기능은 `status`를 포함합니다. 같은 요청이 이미 처리됐으면 `already`이고 다시 반영하지 않습니다.

| `status` | 뜻 |
| --- | --- |
| `already` | 이미 처리됨 |
| `blocked`, `waiting` | 아직 시작할 수 없음. `blockers`에 이유가 있음. `bulk`은 `result`의 작업마다 적음 |
| `approval` | 완료 승인을 요청했음. 승인되면 완료로 바뀜 |
| `late` | 더 이상 담당이 아님. 결과는 이력에만 남음 |
| `conflict` | 같은 항목이 그사이 바뀜. `conflicts`에 처음, 지금, 내 값이 있음. 나머지 항목은 저장됨 |
| `taken`, `full` | 다른 담당이 맡고 있거나 자리가 없음 |

거절은 종료 코드 1과 함께 표준 오류에 `{"status":"error","code","message","details"}`로 나옵니다. 모듈에서는 `BoardError`입니다. 프로그램은 `code`로 판단하세요.

| `code` | 뜻 |
| --- | --- |
| `not_found`, `bad_value`, `bad_field`, `empty` | 입력을 고쳐야 함 |
| `not_allowed`, `not_owner` | 권한이 없음 |
| `closed`, `group_closed`, `wrong_status`, `open_tasks`, `circle`, `other_mode` | 지금 상태나 관계에서 할 수 없음 |
| `busy` | 저장이 겹침. 입력을 그대로 다시 보내면 됨 |
| `older_board` | 3.x 기록이 있어 새 작업판을 만들지 않음. [옮기거나](migration.md) 사용자가 `begin`으로 새로 시작해야 함 |
| `newer_board`, `other_format` | DB 형식이 맞지 않음 |

## 승인받은 행위 실행하기

1. `approval.request`로 행위, 대상, 내용을 올립니다.
2. 실행 직전에 `approval.use`를 같은 행위, 대상, 내용과 `key`로 부릅니다. `allowed`가 `true`일 때만 실행합니다.
3. 결과를 `approval.result`로 남깁니다.

연결이 끊겨 실행했는지 모르면 다시 실행하지 말고 실제 처리 여부를 먼저 확인합니다. 두 번째 `approval.use`는 `reason: used`를 돌려줍니다.

## 변경 받기

`changes --after <revision>`은 그 뒤에 바뀐 작업 번호와 새 `revision`을 줍니다. 자료 폴더의 `.changed` 파일이 바뀔 때 부르면 반복해서 물을 필요가 없습니다. 이 파일의 내용은 쓰지 마세요.

## 버전

기능과 응답 항목이 더해지면 뒤 숫자를, 이름이나 뜻이 바뀌면 앞 숫자를 올립니다.

- 4.1: 예약에 `command`를 더함. 상태 이름 "대기"가 "시작 전"이 되어 내보낸 CSV의 `status_name`과 Markdown도 바뀜(값 `waiting`은 그대로). `list`의 `--mode`를 여러 번 적으면 모두 적용함. 기다리는 것이 있는 작업의 `resume`은 `queued` 대신 `waiting`과 이유를 돌려줌
- 4.0: 3.x의 명령과 응답 형식을 모두 바꿈
