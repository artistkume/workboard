# 내보내기 형식

`export`는 작업 기록을 다른 도구에서 쓰거나 사람이 읽을 파일로 만든다. 프로젝트를 되살리는 용도가 아니다. 그때는 `backup.export`를 쓴다. DB의 구조는 [데이터 구조](data-format.md)에 있다.

```text
node board.mjs export --format json --to D:/내보내기
node board.mjs export --format csv --items 12 --items 15 --to D:/내보내기
node board.mjs export --format markdown --filter '{"status":["done"],"from":"30d"}' --no-history --to D:/내보내기 --files
```

- 대상은 `items`의 번호, `filter`의 조건, 둘 다 없으면 프로젝트 전체다. 과제 번호를 고르면 소속 작업도 함께 나온다. 조건은 `list`와 같고 개수 제한 없이 모두 나온다.
- `history`는 실행과 진행 이력, `records`는 기록과 질문과 승인이다. 둘 다 기본으로 들어가며 `--no-history`, `--no-records`로 뺀다.
- `files`를 켜면 작업판이 보관한 첨부 파일을 `<파일 이름>-files/`에 복사한다. 원본만 연결한 자료는 위치만 적는다.
- `to`를 비우면 파일을 만들지 않고 `parts`에 내용을 돌려준다. 이미 있는 파일은 덮어쓰지 않는다.
- 시각은 모두 `2026-01-31T00:00:00.000Z` 형식의 UTC다. Markdown만 이 PC의 시각으로 적는다.

## JSON

파일 하나다. 값의 뜻은 데이터 구조의 같은 이름 컬럼과 같다.

| 항목 | 뜻 |
| --- | --- |
| `format`, `version` | `rkard-workboard-export`, 형식 버전 1 |
| `exported_at` | 내보낸 시각 |
| `project` | `id` 프로젝트 식별자, `name` 폴더 이름 |
| `selection` | `"all"`, `{"items":[...]}` 또는 `{"filter":{...}}` |
| `items` | 작업과 과제. 번호 순서 |
| `records` | 작업에 속하지 않은 프로젝트 기록. 전체를 내보낼 때만 |

`items` 한 줄에는 `items` 테이블의 항목과 함께 다음이 있다.

| 항목 | 뜻 |
| --- | --- |
| `group` | 소속 과제 번호 |
| `approvals` | 이 작업에 필요한 승인 조건 |
| `tags` | 태그 이름 |
| `links` | 이 작업이 가진 관계. `kind`, 상대의 `number`, `title`, `status` |
| `files` | 연결한 자료. `title`, `kind`, `purpose`, `location`, `repo`, `at`, `size`, `kept` 보관한 파일 이름, `missing` 보관한 파일이 없음 |
| `records` | 기록. `number`, `type`, `title`, `body`, `author`, `at`, `replaces` 대체한 기록 번호, `extra` |
| `questions` | 질문과 답 |
| `approval_requests` | 승인 요청과 결정 |
| `runs` | 담당과 실행 |
| `history` | 진행 이력. `id`, `at`, `actor`, `kind`, `text`, `data` |

`records`, `questions`, `approval_requests`는 `records`를, `runs`와 `history`는 `history`를 뺐을 때 없다.

## CSV

UTF-8(BOM 포함), 쉼표로 나누고 줄바꿈은 CRLF다. 표마다 파일 하나이고 모두 작업 번호 `item`으로 잇는다.

| 파일 | 한 줄 |
| --- | --- |
| `<이름>.csv` | 작업이나 과제 하나. `needs`, `related`, `follows`는 상대 번호, 여러 값은 `; `로 나눈다 |
| `<이름>-records.csv` | 기록 하나. 여러 작업과 관련된 기록은 작업마다 한 줄 |
| `<이름>-questions.csv` | 질문 하나 |
| `<이름>-approvals.csv` | 승인 요청 하나 |
| `<이름>-history.csv` | 이력 하나. `data`는 JSON |

`=`, `+`, `-`, `@`로 시작하는 글은 스프레드시트가 수식으로 실행하지 않도록 앞에 `'`를 붙인다. 원래 글이 필요하면 JSON을 쓴다. 작업에 속하지 않은 프로젝트 기록은 CSV에 없다.

## Markdown

파일 하나다. 작업마다 상태와 분류, 내용, 완료 기준, 결과, 관계, 자료, 기록, 질문, 승인, 이력 순으로 저장된 글을 그대로 적는다. 요약하지 않는다.
