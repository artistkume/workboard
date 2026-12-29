# 버그 신고와 개선 제안

Rkard-workboard 자체의 문제나 개선 아이디어는 [GitHub Issues](https://github.com/artistkume/workboard/issues)에 남겨 주세요. 작업 중인 프로젝트의 할 일이나 제품 관련 결정은 해당 프로젝트의 작업판에서 관리합니다.

## 제보 순서

1. [기존 이슈 검색](https://github.com/artistkume/workboard/issues?q=is%3Aissue)에서 관련 기능과 증상을 검색합니다. 같은 문제가 있으면 기존 이슈에 환경과 재현 정보를 덧붙입니다.
2. 새 이슈라면 아래에서 유형을 고릅니다. 양식이 열리지 않으면 [새 이슈](https://github.com/artistkume/workboard/issues/new/choose)에서 선택합니다.
3. 아래 예시처럼 한 이슈에 한 가지 문제를 적습니다. 마지막으로 민감한 정보를 지웠는지 확인하고 직접 제출합니다. 작업판이 자동으로 제보하지는 않습니다.

| 유형 | 어떤 내용을 적나요? | 제목 예시 |
| --- | --- | --- |
| [버그 신고](https://github.com/artistkume/workboard/issues/new?template=bug_report.md) | 환경, 재현 순서, 기대한 결과, 실제 결과, 발생 빈도 | 프로젝트 전환 뒤 이전 프로젝트의 할 일이 남습니다 |
| [개선 제안](https://github.com/artistkume/workboard/issues/new?template=feature_request.md) | 작업 상황, 불편한 점, 원하는 동작, 개선을 확인할 기준 | 현재 작업 카드에서 대기 이유를 바로 보고 싶습니다 |

버그를 재현할 때는 가능한 한 빈 임시 폴더와 가상의 작업 이름을 사용하세요. 전송 여부가 불확실하다면 다시 보내지 말고 수신 채팅에서 도착 여부를 먼저 확인하세요.

## 첨부 전에 확인할 것

- 화면에서 프로젝트 이름, 저장소 주소, 계정명, 절대 경로, 채팅 내용과 세션 ID를 가립니다.
- 인증 토큰, 환경 변수 값, 전체 로그, `.workboard/data` 폴더와 백업는 첨부하지 않습니다.
- 필요한 경우 가상의 항목으로 만든 최소 예시와 오류 메시지 일부만 제공합니다. 보안 문제나 민감한 정보 노출은 상세 내용을 이슈에 올리기 전에 관리자에게 비공개로 알리세요.
