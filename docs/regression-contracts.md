# v0.1.0 회귀 계약

기준은 C60 `fabb8b512610ce8b1b813c6862f2b36be53dc5d3`이다. 기준 체크아웃의 `npm test`는 153개를 실행한다. `tests/baseline-v010.json`은 파일별 등록식 전체를 보존하며, `npm run test:baseline`은 현재 등록과 비교한다. 154개 정적 등록식에는 73개 호환 사례를 실행하는 `check` 도우미 선언 1개가 포함되어 런타임 시험 수와 다르다. 등록이 사라지거나 `skip`, `todo`, `only`가 발견되면 실패한다. 이 검사는 실행 결과를 대신하지 않으며 `npm test`와 함께 실행한다.

각 기준 시험의 정확한 이름은 JSON 등록 목록에 있다. 다음은 누락 여부를 확인할 파일별 기능 계약 목록이다.

| 계약 파일                                | 기준 등록 수 |
| ---------------------------------------- | -----------: |
| `tests/admin-api.test.ts`                |            1 |
| `tests/attachments-api.test.ts`          |            1 |
| `tests/auth.test.ts`                     |            1 |
| `tests/backup.test.ts`                   |            3 |
| `tests/bindings.test.ts`                 |            1 |
| `tests/bursts.test.ts`                   |            1 |
| `tests/cancel.test.ts`                   |            1 |
| `tests/character-preview.test.ts`        |            1 |
| `tests/characters.test.ts`               |            1 |
| `tests/chat-api.test.ts`                 |            1 |
| `tests/console.test.ts`                  |            1 |
| `tests/decision.test.ts`                 |            1 |
| `tests/deletion.test.ts`                 |            1 |
| `tests/discord-commands.test.ts`         |            1 |
| `tests/discord-context.test.ts`          |            1 |
| `tests/discord-delivery.test.ts`         |            2 |
| `tests/discord-settings.test.ts`         |            1 |
| `tests/discord-sharing.test.ts`          |            1 |
| `tests/discord.test.ts`                  |            1 |
| `tests/engine.test.ts`                   |            1 |
| `tests/events.test.ts`                   |            1 |
| `tests/features-api.test.ts`             |            1 |
| `tests/gemini.test.ts`                   |            1 |
| `tests/governance.test.ts`               |            2 |
| `tests/history.test.ts`                  |            2 |
| `tests/images.test.ts`                   |            2 |
| `tests/inbox.test.ts`                    |            1 |
| `tests/instagram-adapter.test.ts`        |            1 |
| `tests/instagram-links.test.ts`          |            1 |
| `tests/instagram-probe.test.ts`          |            1 |
| `tests/instagram-webhook.test.ts`        |            1 |
| `tests/lifecycle.test.ts`                |            2 |
| `tests/links.test.ts`                    |            1 |
| `tests/media-links.test.ts`              |            1 |
| `tests/media.test.ts`                    |            1 |
| `tests/memory-api.test.ts`               |            1 |
| `tests/memory.test.ts`                   |            1 |
| `tests/migration.test.ts`                |            1 |
| `tests/openai.test.ts`                   |            2 |
| `tests/openrouter.test.ts`               |            1 |
| `tests/operations.test.ts`               |            2 |
| `tests/outbox.test.ts`                   |            2 |
| `tests/platforms.test.ts`                |            1 |
| `tests/policy.test.ts`                   |            2 |
| `tests/revocation.test.ts`               |            1 |
| `tests/room-delete.test.ts`              |            1 |
| `tests/rooms-api.test.ts`                |            1 |
| `tests/scenarios/compatibility.test.ts`  |           74 |
| `tests/scenarios/group-deletion.test.ts` |            1 |
| `tests/scenarios/resilience.test.ts`     |            8 |
| `tests/scenarios/temporary-api.test.ts`  |            1 |
| `tests/schedules.test.ts`                |            2 |
| `tests/scopes.test.ts`                   |            1 |
| `tests/search.test.ts`                   |            1 |
| `tests/speech-providers.test.ts`         |            1 |
| `tests/speech.test.ts`                   |            1 |
| `tests/state.test.ts`                    |            1 |
| `tests/storage.test.ts`                  |            1 |
| `tests/style.test.ts`                    |            1 |
| `tests/summaries.test.ts`                |            1 |
| `tests/voice-room.test.ts`               |            1 |
| `tests/workspace.test.ts`                |            1 |

## 변경된 기대값과 확장 시험

- Discord 발언자 ID는 표시명이나 원시 사용자 ID 대신 `[플랫폼, 수신 계정, 사용자 ID]` 범위의 안정 식별자를 쓴다. `discord-context`, `participants`, `scopes`, `conversation-directory`, `account-sharing` 시험이 계정 격리와 동일 표시명 비연결을 검증한다.
- 이미지 생성 요청 예문 `사진이 좋아`는 일상적인 언급과 요청을 구분하기 위해 `사진 한 장`으로 변경했다. `message-composition`의 명시·모호 요청, `images`·`image-runtime`·`instagram-images`의 실제 기능 경로에서 단순 언급 시 유료 생성이 발생하지 않는 계약을 추가했다.
- 호환 R05의 기본 문장 수는 고정 1–3 대신 캐릭터에 설정한 정확한 값 1을 기대한다. 풍부한 답변 4–6 계약은 유지한다. `persona-behavior`와 `persona-preview`가 특성·설정·미리보기의 같은 프롬프트 적용을 확인한다.
- 기존 브라우저 동작 검사는 유지하고 공통 하네스와 종료 함수를 추출했다. `smoke`, `faults`, `voice`, `accounts`가 실제 로컬 HTTP, 한글 IME, 편집·재시도·새 방 선택, 모바일, 모의 녹음 수명, 선택적 계정 기억 공유 및 네이티브 방 관리 경로를 추가한다. 장치·외부 계정은 합성 조건이다.
- 기존 예약 기대값은 유지한다. 시간대·상대 날짜·동의·취소·조용한 시간·재시작 후 밀린 작업 억제를 새 `timezones`, `relative-events`, `event-reminders`, `schedules` 시험으로 확장한다.

신규 파일도 `scripts/test.mjs`가 재귀 검색하므로 별도 수동 등록 없이 실행된다. 새 계약은 참여 모드·대상·개인 거부, 페르소나·감정·기억 근거 및 삭제, 멀티모달 취소, 공급자별 모델·사용량, 웹 상태 경합, Discord 권한·스레드·음성 재접속, Instagram 순서·시간 범위·권한 진단·계정 공유를 포함한다. 실제 실행 수·누락 목록·결과 로그는 실행 환경의 비공개 증거로 보존하고 공개 저장소에 운영 데이터나 작업 보고서를 넣지 않는다.
