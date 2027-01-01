# HTTP API 계약

JSON 접두어는 `/api/v1`이다. Web은 같은 Origin의 HttpOnly·SameSite=Strict 세션 쿠키를 사용한다. 변경 요청에는 `X-NHS-Request: 1`이 필요하고, Origin 헤더가 있으면 설정한 `WEB_ORIGIN`과 일치해야 한다. 사용자 ID는 세션에서 결정하며 요청 본문으로 권한을 바꾸지 않는다. 세션 토큰 원문은 DB에 저장하지 않는다.

유효하지 않은 입력은 400, 미로그인은 401, 권한 거절은 403, 보이지 않는 방·파일은 404, 로그인 제한은 429, 준비되지 않은 선택 기능이나 종료 중 서비스는 503이다. 오류 JSON은 `error` 문자열을 사용하며 공급자의 응답 본문·키를 노출하지 않는다. HTTP 전송·본문 크기 오류는 Express의 제한을 따른다.

| Method | Path                                | 권한과 조건                                         |
| ------ | ----------------------------------- | --------------------------------------------------- |
| GET    | `/api/v1/admin/backups`             | 소유자                                              |
| POST   | `/api/v1/admin/backups`             | 소유자                                              |
| POST   | `/api/v1/admin/backups/:id/verify`  | 소유자                                              |
| GET    | `/api/v1/admin/deliveries`          | 소유자                                              |
| PATCH  | `/api/v1/admin/deliveries/:id`      | 소유자                                              |
| GET    | `/api/v1/admin/settings`            | 소유자                                              |
| PATCH  | `/api/v1/admin/settings`            | 소유자                                              |
| GET    | `/api/v1/admin/status`              | 소유자                                              |
| GET    | `/api/v1/admin/usage`               | 소유자                                              |
| GET    | `/api/v1/characters`                | 인증, 응답은 사용자/방 범위로 제한                  |
| POST   | `/api/v1/characters`                | 소유자                                              |
| DELETE | `/api/v1/characters/:id`            | 소유자                                              |
| PATCH  | `/api/v1/characters/:id`            | 소유자                                              |
| POST   | `/api/v1/characters/:id/clone`      | 소유자                                              |
| POST   | `/api/v1/characters/:id/preview`    | 인증, 응답은 사용자/방 범위로 제한                  |
| POST   | `/api/v1/characters/:id/restore`    | 소유자                                              |
| GET    | `/api/v1/characters/:id/revisions`  | 인증, 응답은 사용자/방 범위로 제한                  |
| GET    | `/api/v1/characters/:id/usage`      | 소유자                                              |
| GET    | `/api/v1/directory`                 | 인증, 응답은 사용자/방 범위로 제한                  |
| POST   | `/api/v1/invites`                   | 소유자                                              |
| POST   | `/api/v1/invites/accept`            | 유효한 미사용 초대                                  |
| GET    | `/api/v1/links`                     | 인증 + 자신의 항목/목적지 접근                      |
| POST   | `/api/v1/links`                     | 인증 + 자신의 항목/목적지 접근                      |
| DELETE | `/api/v1/links/:id`                 | 인증 + 자신의 항목/목적지 접근                      |
| POST   | `/api/v1/links/:id/confirm`         | 인증 + 자신의 항목/목적지 접근                      |
| POST   | `/api/v1/media`                     | 인증 + 파일/방 접근, 삭제는 파일 소유자             |
| DELETE | `/api/v1/media/:id`                 | 인증 + 파일/방 접근, 삭제는 파일 소유자             |
| GET    | `/api/v1/media/:id`                 | 인증 + 파일/방 접근, 삭제는 파일 소유자             |
| GET    | `/api/v1/memories`                  | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| POST   | `/api/v1/memories`                  | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| DELETE | `/api/v1/memories/:id`              | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| PATCH  | `/api/v1/memories/:id`              | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| GET    | `/api/v1/memories/:id/grants`       | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| POST   | `/api/v1/memories/:id/grants`       | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| GET    | `/api/v1/memories/:id/sources`      | 인증 + 유효한 방/출처 범위, 변경·공유는 기억 소유자 |
| GET    | `/api/v1/preferences`               | 인증 + 자신의 항목/목적지 접근                      |
| PATCH  | `/api/v1/preferences`               | 인증 + 자신의 항목/목적지 접근                      |
| GET    | `/api/v1/rooms`                     | 인증, 응답은 사용자/방 범위로 제한                  |
| POST   | `/api/v1/rooms`                     | 인증, 응답은 사용자/방 범위로 제한                  |
| DELETE | `/api/v1/rooms/:id`                 | 인증 + 방 소유자                                    |
| PATCH  | `/api/v1/rooms/:id`                 | 인증 + 방 소유자                                    |
| GET    | `/api/v1/rooms/:id/events`          | 인증 + 방 구성원                                    |
| GET    | `/api/v1/rooms/:id/members`         | 인증 + 방 구성원                                    |
| POST   | `/api/v1/rooms/:id/members`         | 인증 + 방 소유자                                    |
| DELETE | `/api/v1/rooms/:id/members/:userId` | 인증 + 방 소유자                                    |
| GET    | `/api/v1/rooms/:id/messages`        | 인증 + 방 구성원                                    |
| POST   | `/api/v1/rooms/:id/messages`        | 인증 + 방 구성원                                    |
| GET    | `/api/v1/rooms/:id/settings`        | 인증 + 방 구성원                                    |
| PATCH  | `/api/v1/rooms/:id/settings`        | 인증 + 방 소유자                                    |
| POST   | `/api/v1/rooms/:id/transcribe`      | 인증 + 방 구성원                                    |
| GET    | `/api/v1/schedules`                 | 인증 + 자신의 항목/목적지 접근                      |
| POST   | `/api/v1/schedules`                 | 인증 + 자신의 항목/목적지 접근                      |
| DELETE | `/api/v1/schedules/:id`             | 인증 + 자신의 항목/목적지 접근                      |
| DELETE | `/api/v1/session`                   | 인증, 응답은 사용자/방 범위로 제한                  |
| GET    | `/api/v1/session`                   | 공개 세션 확인 / 로그인                             |
| POST   | `/api/v1/session`                   | 공개 세션 확인 / 로그인                             |
| POST   | `/api/v1/session/setup`             | 최초 등록 코드, 기존 사용자 없음                    |
| GET    | `/api/v1/sessions`                  | 인증 + 자신의 항목/목적지 접근                      |
| DELETE | `/api/v1/sessions/:id`              | 인증 + 자신의 항목/목적지 접근                      |
| GET    | `/api/v1/summaries`                 | 인증 + 방 접근, 승인은 해당 참여자                  |
| POST   | `/api/v1/summaries/:id/approve`     | 인증 + 방 접근, 승인은 해당 참여자                  |
| POST   | `/api/v1/turns/:id/cancel`          | 인증 + 방 접근, 취소·재생성은 자신의 요청           |
| POST   | `/api/v1/turns/:id/regenerate`      | 인증 + 방 접근, 취소·재생성은 자신의 요청           |
| POST   | `/api/v1/turns/:id/speech`          | 인증 + 방 접근, 취소·재생성은 자신의 요청           |
| GET    | `/api/v1/voice/status`              | 인증, 응답은 사용자/방 범위로 제한                  |
| GET    | `/health`                           | 공개, 본문 진단 없음                                |
| GET    | `/media/:id/:token`                 | 만료되는 단일 파일 토큰, 취소·만료 재검사           |
| GET    | `/ready`                            | 공개, 본문 진단 없음                                |
| GET    | `/webhooks/instagram`               | GET 검증 토큰 / POST 원본 HMAC, 활성 계정           |
| POST   | `/webhooks/instagram`               | GET 검증 토큰 / POST 원본 HMAC, 활성 계정           |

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

서버별 입력 스키마가 실제 필드의 최종 정의다. 임의 필드와 인증 정보 설정은 API에서 거절하며 키·모델 선택은 비공개 실행 설정으로 관리한다. 웹의 운영 API는 호출 수·토큰 상한·이미지 활성화·등급·플랫폼 활성화만 변경한다.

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
