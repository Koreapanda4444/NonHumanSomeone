# HTTP API 계약

JSON 접두어는 `/api/v1`이다. Web은 같은 Origin의 HttpOnly·SameSite=Strict 세션 쿠키를 사용한다. 변경 요청에는 `X-NHS-Request: 1`이 필요하고, Origin 헤더가 있으면 설정한 `WEB_ORIGIN`과 일치해야 한다. 사용자 ID는 세션에서 결정하며 요청 본문으로 권한을 바꾸지 않는다. 세션 토큰 원문은 DB에 저장하지 않는다.

유효하지 않은 입력은 400, 미로그인은 401, 권한 거절은 403, 보이지 않는 방·파일은 404, 로그인 제한은 429, 준비되지 않은 선택 기능이나 종료 중 서비스는 503이다. 오류 JSON은 `error` 문자열을 사용하며 공급자의 응답 본문·키를 노출하지 않는다. HTTP 전송·본문 크기 오류는 Express의 제한을 따른다.

| Method | Path                                          | 접근 조건                                       |
| ------ | --------------------------------------------- | ----------------------------------------------- |
| GET    | `/api/v1/admin/backups`                       | 소유자                                          |
| POST   | `/api/v1/admin/backups`                       | 소유자                                          |
| POST   | `/api/v1/admin/backups/:id/verify`            | 소유자                                          |
| GET    | `/api/v1/admin/budgets`                       | 소유자                                          |
| PUT    | `/api/v1/admin/budgets`                       | 소유자                                          |
| GET    | `/api/v1/admin/costs`                         | 소유자                                          |
| GET    | `/api/v1/admin/deliveries`                    | 소유자                                          |
| PATCH  | `/api/v1/admin/deliveries/:id`                | 소유자                                          |
| GET    | `/api/v1/admin/embeddings`                    | 소유자                                          |
| PUT    | `/api/v1/admin/embeddings`                    | 소유자                                          |
| GET    | `/api/v1/admin/images`                        | 소유자                                          |
| PUT    | `/api/v1/admin/images`                        | 소유자                                          |
| GET    | `/api/v1/admin/instagram/diagnostics`         | 소유자                                          |
| POST   | `/api/v1/admin/instagram/diagnostics`         | 소유자                                          |
| GET    | `/api/v1/admin/models`                        | 소유자                                          |
| PUT    | `/api/v1/admin/models/:id`                    | 소유자                                          |
| POST   | `/api/v1/admin/models/:id/test`               | 소유자                                          |
| GET    | `/api/v1/admin/models/compatible`             | 소유자                                          |
| PUT    | `/api/v1/admin/models/compatible`             | 소유자                                          |
| GET    | `/api/v1/admin/models/diagnostics`            | 소유자                                          |
| GET    | `/api/v1/admin/models/fallback`               | 소유자                                          |
| PUT    | `/api/v1/admin/models/fallback`               | 소유자                                          |
| GET    | `/api/v1/admin/models/ollama`                 | 소유자                                          |
| PUT    | `/api/v1/admin/models/ollama`                 | 소유자                                          |
| POST   | `/api/v1/admin/models/ollama/status`          | 소유자                                          |
| GET    | `/api/v1/admin/models/routes`                 | 소유자                                          |
| PUT    | `/api/v1/admin/models/routes`                 | 소유자                                          |
| GET    | `/api/v1/admin/overview`                      | 소유자                                          |
| GET    | `/api/v1/admin/participation/classifier`      | 소유자                                          |
| PUT    | `/api/v1/admin/participation/classifier`      | 소유자                                          |
| GET    | `/api/v1/admin/participation/decisions`       | 소유자                                          |
| POST   | `/api/v1/admin/platforms/:platform/reconnect` | 소유자                                          |
| GET    | `/api/v1/admin/pricing`                       | 소유자                                          |
| POST   | `/api/v1/admin/pricing`                       | 소유자                                          |
| GET    | `/api/v1/admin/settings`                      | 소유자                                          |
| PATCH  | `/api/v1/admin/settings`                      | 소유자                                          |
| GET    | `/api/v1/admin/status`                        | 소유자                                          |
| GET    | `/api/v1/admin/usage`                         | 소유자                                          |
| GET    | `/api/v1/budgets`                             | 인증 + 해당 방/본인 리소스의 권한               |
| PUT    | `/api/v1/budgets`                             | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/characters`                          | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/characters`                          | 소유자                                          |
| DELETE | `/api/v1/characters/:id`                      | 소유자                                          |
| PATCH  | `/api/v1/characters/:id`                      | 소유자                                          |
| GET    | `/api/v1/characters/:id/avatar`               | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/characters/:id/clone`                | 소유자                                          |
| GET    | `/api/v1/characters/:id/export`               | 소유자                                          |
| POST   | `/api/v1/characters/:id/preview`              | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/characters/:id/restore`              | 소유자                                          |
| GET    | `/api/v1/characters/:id/revisions`            | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/characters/:id/usage`                | 소유자                                          |
| POST   | `/api/v1/characters/import`                   | 소유자                                          |
| POST   | `/api/v1/characters/import/review`            | 소유자                                          |
| GET    | `/api/v1/conversations/directory`             | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/directory`                           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/invites`                             | 소유자                                          |
| POST   | `/api/v1/invites/accept`                      | 유효한 미사용 초대                              |
| GET    | `/api/v1/links`                               | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/links`                               | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/links/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/links/:id/confirm`                   | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/links/:id/sharing`                   | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/media`                               | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/media/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/media/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/media/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/memories`                            | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/memories`                            | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/memories/:id`                        | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/memories/:id`                        | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/memories/:id/duplicates`             | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/memories/:id/grants`                 | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/memories/:id/grants`                 | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/memories/:id/sources`                | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/memories/:id/unmerge`                | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/memories/merge`                      | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/models/fallback`                     | 인증 + 해당 방/본인 리소스의 권한               |
| PUT    | `/api/v1/models/fallback`                     | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/preferences`                         | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/preferences`                         | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms`                               | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms`                               | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/rooms/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/rooms/:id/conversation/history`      | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/conversation/history`      | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/rooms/:id/conversation/preference`   | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/conversation/preference`   | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id/conversation/preference`   | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/events`                    | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/media`                     | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/members`                   | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/members`                   | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/rooms/:id/members/:userId`           | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/memories/review`           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/memories/review`           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/memories/search`           | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/rooms/:id/memory/index`              | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/memory/index`              | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/memory/index`              | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/messages`                  | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/messages`                  | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/messages/search`           | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id/navigation`                | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/participation`             | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id/participation`             | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/participation/preference`  | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id/participation/preference`  | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/reactions`                 | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id/reactions`                 | 인증 + 해당 방/본인 리소스의 권한               |
| PUT    | `/api/v1/rooms/:id/reactions/assets`          | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/settings`                  | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/rooms/:id/settings`                  | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/rooms/:id/state`                     | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/state/reset`               | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/summaries/refresh`         | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/time/parse`                | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/rooms/:id/transcribe`                | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/schedules`                           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/schedules`                           | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/schedules/:id`                       | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/schedules/:id`                       | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/schedules/policy`                    | 인증 + 해당 방/본인 리소스의 권한               |
| PUT    | `/api/v1/schedules/policy`                    | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/session`                             | 공개 확인 또는 로그인                           |
| GET    | `/api/v1/session`                             | 공개 확인 또는 로그인                           |
| POST   | `/api/v1/session`                             | 공개 확인 또는 로그인                           |
| POST   | `/api/v1/session/setup`                       | 최초 코드 + 기존 계정 없음                      |
| GET    | `/api/v1/sessions`                            | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/sessions/:id`                        | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/summaries`                           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/summaries`                           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/summaries/:id/approve`               | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/summaries/:id/cancel`                | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/summaries/:id/withdraw`              | 인증 + 해당 방/본인 리소스의 권한               |
| DELETE | `/api/v1/turns/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| PATCH  | `/api/v1/turns/:id`                           | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/turns/:id/cancel`                    | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/turns/:id/image-confirmation`        | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/turns/:id/regenerate`                | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/turns/:id/speech`                    | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/turns/:id/versions`                  | 인증 + 해당 방/본인 리소스의 권한               |
| POST   | `/api/v1/turns/:id/versions`                  | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/usage`                               | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/usage/costs`                         | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/api/v1/voice/status`                        | 인증 + 해당 방/본인 리소스의 권한               |
| GET    | `/health`                                     | 공개 확인 또는 로그인                           |
| GET    | `/media/:id/:token`                           | 만료 단일 파일 토큰 + 현재 접근/만료 재검사     |
| GET    | `/ready`                                      | 공개 확인 또는 로그인                           |
| GET    | `/webhooks/instagram`                         | GET 검증 토큰 / POST 원본 서명 + 활성 수신 계정 |
| POST   | `/webhooks/instagram`                         | GET 검증 토큰 / POST 원본 서명 + 활성 수신 계정 |

## 주요 요청과 응답

- `POST /session`: `{name, password}`. 성공 시 세션 쿠키와 공개 사용자 정보를 반환한다. `POST /session/setup`은 여기에 `setupToken`, `POST /invites/accept`는 `token`이 추가된다. 초대 수락 뒤 로그인한다. 세션 조회는 `{user, setupRequired}`다.
- `POST /rooms`: `{name, kind?}`. `kind`는 `personal|group|temporary`다. 방 구성원은 디렉터리의 로컬 사용자 ID로 지정한다. 목록은 접근 가능한 방만 반환하고 `q`는 이름 검색이다. 방 설정 PATCH는 선택한 캐릭터·버전·표현 범위·말투·참여 모드·활성화를 받는다.
- `POST /rooms/:id/messages`: `{clientRequestId, text, replyTo?, confirmedImage?, attachments?:[{id,mime}]}`. 202와 `{turnId, requestId}`를 반환한다. 같은 사용자·수신 계정의 요청 ID는 중복 생성하지 않는다. `regenerate`에는 새 `clientRequestId`를 보낸다. 취소는 기존 turn ID를 사용한다.
- `GET /rooms/:id/events`: SSE에는 진행 상태·순번·turn ID만 포함된다. `Last-Event-ID` 또는 `after`로 재접속하며, 메시지 내용은 메시지 GET으로 다시 읽는다. 미검사 토큰은 스트리밍하지 않는다. 일시적 SSE 단절 뒤에도 최신 메시지 상태를 읽을 수 있다.
- 캐릭터 POST/PATCH는 공개 캐릭터 스키마 전체를 받는다. 복제는 새 `id`, 복원은 `revision`을 받는다. 미리보기는 `{text, character?}`를 받아 모델을 호출하지만 대화·기억·캐릭터 상태에 저장하지 않는다. 비활성화는 사용 중인 방이 있으면 대체 캐릭터가 필요하다.
- 기억 GET은 `roomId` 범위를 지정한다. 기억 POST는 `{roomId, text, sourceIds, explicit?}`를 받는다. PATCH는 승인·정정·고정·만료 조정을 구분한다. 공유 POST는 `{identityId, active}`다. 연결 POST는 `{platform}`으로 코드를 발급하며 실제 DM 증명 후 Web의 confirm으로 완료한다. 기억 공유는 별도다.
- 예약은 미래 시각·시간대·목적지·텍스트·명시적 동의가 필요하다. 만료·취소·조용한 시간·중지·멤버십을 발송 직전에도 확인한다. 원래 시각을 놓친 예약은 시작 직후 재생하지 않는다.
- `POST /media`는 바이너리 본문과 `Content-Type`, `X-Room-ID`, URL 인코딩한 `X-File-Name`을 받는다. 메시지에는 반환된 파일 ID를 연결한다. 저장 파일은 최대 10 MiB, 음성 인식 전용 업로드는 최대 5 MiB다. `POST /rooms/:id/transcribe`의 인식 텍스트는 자동 전송하지 않는다. `POST /turns/:id/speech`는 검사된 AI 답변을 WAV로 제공하며 `X-NHS-Generated-Voice: 1`을 표시한다.
- 운영용 발송 조정 PATCH는 `unknown`에 한해 `{status:sent|failed, remoteId?}`로 외부 대조 결과를 기록한다. 메시지를 재전송하지 않는다. 백업 POST는 스냅샷을 생성하고 verify POST는 체크섬과 최신 제한 이력을 검사한다. 복구 적용은 오프라인 CLI에서 새 디렉터리로만 한다.

서버별 입력 스키마가 실제 필드의 최종 정의다. 임의 필드와 API를 통한 인증 정보 설정은 거절한다. 키는 비공개 환경 설정에 두며 모델 카탈로그·작업별 선택·예산·요금표는 소유자 API에서 관리한다. 구성 확인은 인증 성공이나 실제 생성 성공과 구분한다.

Personal participation controls: authenticated room members can GET or PATCH
`/api/v1/rooms/:id/participation/preference`. PATCH accepts `{automatic?: boolean,
scope?: "room"|"guild"|"global"}`; omission removes that override. The actor is
always the session user. GET returns effective consent and that user's overrides,
never another person's preferences. A missing guild scope is rejected.

Owner-only `GET /api/v1/admin/participation/classifier` and `PUT` on the same
path manage `{enabled, hourlyCalls, timeoutMs}`. Defaults are false, 10/hour,
1500 ms; timeout is bounded to 10–5000 ms. Only ambiguous local AUTO decisions
can call the configured text provider for strict JSON classification (80 tokens,
one attempt, no repair). Hourly reservations are independent of reply budgets;
failed/late calls remain counted. Exhaustion, malformed output and timeout choose
silence. No classifiers are called for names, unrelated conversations or direct
requests. These endpoints use normal owner authentication and CSRF protection.

`GET /api/v1/admin/participation/decisions?roomId=...` is owner-only. It
returns at most 100 recent decisions with behavior, a fixed reason code and
actual classifier/generation call flags. Records contain no input, reply or
model prompt; they expire after 24 hours and are bounded per room. Operations
displays this endpoint and provides the opt-in classifier controls.

Room members can `GET /api/v1/rooms/:id/state` for the current fictional
character's emotion vector and legacy calm/energy/focus values. It contains no
input bodies, actor histories or event-ledger identifiers. Only the room owner
can `POST /api/v1/rooms/:id/state/reset` with `{}`. Reset cancels current work
and resets this character/room/segment; other rooms and segments are unchanged.
Already applied event markers remain idempotent after reset. Temporary-room
state is kept only in its transient engine and disappears with that conversation.

Members can GET/PATCH/DELETE `/api/v1/rooms/:id/conversation/preference` for their own character-specific address, speech, jokes and length settings. PATCH accepts `{scope:"room"|"private",value:{...}}`; DELETE uses the optional scope query. Private scope is retained separately from room settings. Actor IDs are derived from authentication.

## 확장 요청과 접근 범위

- `GET /admin/status`의 `provider`, `model`은 기본 텍스트 작업의 실제 선택값이다. `modelRouteAvailable=false`여도 상태와 모델 목록은 읽을 수 있다. `GET /admin/models`의 `current.routeAvailable`도 같은 의미다. 실제 인증 성공을 뜻하지 않는다.
- 모델 등록 `PUT /admin/models/:id`는 `{id,provider,modelId,family,tasks,vision?,stream?,contextTokens?,maxOutputTokens?,enabled?}`다. runtime 접두어 항목은 실행 구성에서 관리한다. `PUT /admin/models/routes`는 `{text,classification,summary,extraction}`의 카탈로그 ID를 받으며 classification의 inherit와 summary/extraction의 local만 예약값이다. 호환·Ollama 연결은 독립 엔드포인트다. 키는 받지 않는다.
- `POST /admin/models/:id/test`는 `{mode:"mock"|"live",allowActualCall?,requestId?,task?,roomId?,mediaId?}`다. 기본 mock, live는 명시적 허용이 필요하다. 음성은 접근 가능한 roomId, STT는 같은 방의 소유/접근 가능한 음성 mediaId가 필요하다. 결과는 본문 대신 실제 시도·모의 여부·지원 검사·범주·지연을 반환한다.
- `POST /admin/instagram/diagnostics`는 `{mode:"mock"|"account",allowActualRead?}`다. account는 명시적 읽기 허용이 필요하며 응답은 계정 읽기와 webhook·송신 미검증을 구분한다. 이미지 송신 선언만으로 실계정 성공을 만들지 않는다.
- `PUT /admin/budgets`는 scope(server/user/task/personal), 필요 대상 actorId/task, dailyCalls/dailyTokens/dailyImages/dailyAudioSeconds/dailyCost와 비용 통화를 받는다. 개인 `/budgets`는 인증된 본인으로 한정한다. 단가 POST는 적용일·통화·입출력 토큰/이미지/음성 단위의 버전을 저장한다. 비용 GET은 실제 사용량·추정·미확인을 분리한다. 상세 필드는 budgets/pricing 입력 스키마를 따른다.
- 방 `GET/PATCH /rooms/:id/participation`은 유효 모드·출처·직접 재정의·시간·대상·빈도·영향 방을 다룬다. PATCH는 `{mode?,followupWindowMs?,targets?,limits?}`이며 null은 해당 재정의를 해제한다. 상위 중지와 대상 제한을 우회하지 않는다. 일반 방 소유자/해당 관리자가 변경한다. Discord 서버 방은 Web 소유자이면서 방 구성원인 관리 권한이 필요하다. 개인 거부 API는 그 사용자만 변경한다.
- Web 일반 방의 변경·삭제·멤버·캐릭터·상태 초기화는 방 소유자가 관리한다. Discord 서버 방의 Web 관리는 방 구성원인 NHS 소유자에게 제한한다. 네이티브 역할 위임은 실제 Discord 명령에서 현재 역할을 검사한다. 소유자 역할도 비공개 방 멤버십을 자동으로 얻지 않는다.
- 메시지 GET은 배열이며 `limit,before,from,around`의 순번 커서를 지원한다. 검색은 `q,sender,fromAt,untilAt,offset,limit`다. `replyAvailable`은 현재 구간·유효 기간·표현 범위·활성 버전·파생 기억 접근을 검사한 답장 가능 여부다. POST replyTo도 같은 규칙을 적용하고 원문 최대 2,000자·출처를 모델 입력에 연결한다. 생성·전송 때 다시 검사한다.
- `PATCH/DELETE /turns/:id`는 본인 원문과 `{clientRequestId,text?}`를 사용한다. 변경은 새 불변 출처로 바꾸고 파생 답변/기억을 무효화한다. 외부 원문 수정·삭제가 확인되지 않으면 local/unverified로 표시한다. `GET /turns/:id/versions`, `POST /turns/선택할답변ID/versions`의 빈 객체는 해당 버전 선택을 관리하며 과거 네이티브 메시지를 재발송하지 않는다.
- `GET/POST /rooms/:id/memories/review`, 중복·merge/unmerge, 소유 기억의 승인/정정/취소/재확인·기간·중요도·출처는 인증된 범위에서 처리한다. `GET/POST/DELETE /rooms/:id/memory/index`도 권한을 적용한다. 미설치·비활성 임베딩은 키워드 경로를 유지한다.
- `GET /links/:id/sharing?sourceRoomId=...`는 자신의 정확한 연결 대상과 읽을 수 있는 승인 사실 선택지·공유 방향·활성 허용 수를 반환한다. Web에서 정확한 계정을 확인하는 상자를 선택한 뒤 confirm을 실행한다. API confirm은 빈 객체를 받으며 사전에 완료한 DM 증명이 필요하고 연결만으로 공유되지 않는다. 기억별 grants POST는 해당 소유자가 `{identityId,active}`를 지정한다.
- `GET /conversations/directory`는 접근 가능한 방만 캐릭터·플랫폼·수신 계정·종류·허용 기억 수로 구분한다. 필터와 합계에도 다른 사람의 비공개 방 본문을 넣지 않는다. 네이티브 방의 Web 입력은 로컬 관리 경로이며 외부 플랫폼으로 발송하지 않는다.
- `POST /rooms/:id/time/parse`는 상대 표현을 시간대·발화 시점에 맞춰 확인한다. 일정 생성/수정은 확정 시각·목적지·동의가 필요하다. schedules/policy는 사용자별 조용한 시간·한도를 다루며 알림과 한 번의 동의형 후속 연락을 구분한다.
- `GET /admin/overview`는 플랫폼/방/캐릭터/작업/공급자/모델/사용자/기간 필터에 맞춘 메타데이터·비용·불확실 발송·오류·캐릭터·백업을 반환한다. `POST /admin/platforms/:platform/reconnect`는 `{delayMs:0..30000}`이며 discord 또는 instagram만 독립 재연결한다. 다른 플랫폼을 재시작하지 않는다.

전체 필드의 최종 검증은 실제 서버 입력 스키마가 담당한다. 인증 정보·요청/응답 본문을 진단 결과에 붙이지 않으며, 수동 실계정 근거는 저장소 밖에 보관한다.
