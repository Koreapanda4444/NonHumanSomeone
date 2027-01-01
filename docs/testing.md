# 검증 방법과 결과의 의미

`npm run lint`는 서버·공통 엔진·어댑터·시험·스크립트의 TypeScript, Web TypeScript, 엔진 의존 경계, 코드 형식을 확인한다. `npm test`는 `tests/**/*.test.ts`의 합성 단위·통합·장애 시나리오를 실행한다. `npm run build`는 서버와 CLI, Web 정적 파일을 생성한다. `npm run test:web`는 실제 HTTP 서버와 Chromium으로 등록·대화·첨부·캐릭터 버전 편집 및 복원·기억 정정·연결 코드·운영·백업·모바일 너비·두 가지 로그아웃 경로를 조작한다.

| 시험 묶음     | 확인하는 동작                                                                  | 확인하지 않는 조건                                       |
| ------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| 회귀 대조     | v0.1.0 실제 153개 시험·기존 73개 호환 시나리오와 신규 계약                     | 이전 소스 재사용 또는 원래 운영 데이터의 동일성          |
| 기억 검색     | 40개 한국어 표현 변형과 20개 무관 질의의 합성 주제 검색                        | 모든 주제의 의미 검색 정확도                             |
| 격리          | 개인 합성 문구가 다른 사용자·플랫폼·그룹·스레드의 검색과 모델 입력·출력에 없음 | 임의의 악성 프롬프트에 대한 형식적 보안 증명             |
| 동시성        | 10개 방에 각 20건, 일부 중복, 특정 공급자·전송 장애, 방별 순서·분리            | 대규모 서비스 부하와 다중 서버 확장                      |
| 재시작        | 실제 하위 프로세스 강제 종료 후 불확실 전송 격리·중복 입력 무재생              | 외부 서비스가 전송했으나 응답하지 않은 결과의 자동 판별  |
| 개인정보 경합 | 생성·큐·외부 ACK와 방 삭제·기억 삭제가 겹쳐도 삭제 내용이 재저장되지 않음      | 이미 전달된 외부 메시지 회수와 물리 디스크 포렌식 삭제   |
| 복구          | 실제 SQLite·파일 백업, 최신 제한 이력 재적용, 만료·공유 해제, 손상 거부        | 유실된 최신 삭제 이력을 오래된 백업만으로 재구성         |
| 파일·음성     | 형식·권한·용량·FFmpeg 실제 디코딩·원음 비보존·동의 변화                        | 실제 마이크·스피커·음성 네트워크 품질                    |
| 공급자·플랫폼 | OpenAI·Gemini·OpenRouter·Discord·Instagram·S3의 모의 계약                      | 실제 계정 권한·결제·모델 품질·토큰 갱신·서비스 정책 승인 |

## 외부 인증 없는 점검

```sh
npm ci --ignore-scripts
npm run lint
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:web
npm run doctor
npm run instagram:check
npm run cutover:rehearse
```

FFmpeg를 설치해야 실제 오디오 디코딩 검증이 실행된다. Playwright 브라우저 설치가 불가능하면 별도로 설치된 호환 Chromium의 실행 경로를 `CHROMIUM_PATH`로 지정한다. 서버 데이터와 운영 계정을 사용하지 않는다. 복구 시험과 강제 종료 시험은 임시 디렉터리를 생성하고 정리한다.

## 실제 연동을 확인할 때

Web은 로컬 기동 성공과 인터넷 배포 성공을 구분한다. Discord는 별도 테스트 봇의 지정 DM·채널·스레드에서 각각 송수신을 확인하고, 실제 음성은 참여자 동의와 새 참여자 일시 정지까지 직접 확인한다. Instagram은 전문 계정·앱 권한·webhook 수신·응답 시간 범위를 실제 계정에서 확인한다. 기본 `instagram:check`는 모의 시험이다. `--live`는 명시적 환경 설정을 요구하고 계정 읽기만 수행하며, `--send --inbound=...`는 지정 수신자와 최근 실수신 기록이 있어야 한다. 발송 시험 CLI는 서버를 먼저 중지한다.

각 외부 공급자는 공급자·모델·목적별로 설정하고 최소 입력으로 결과·사용량을 확인한다. 하나가 실패해도 다른 공급자로 개인 내용을 자동 재전송하지 않는다. S3는 실제 버킷의 비공개 ACL·저장·읽기·삭제·네트워크 오류를 별도로 확인한다. Docker·systemd·공개 DNS와 TLS도 실제 호스트에서 별도 점검한다.

운영자는 실행 버전·커밋·환경·명령·결과를 개인 기록에 보존하고, **실제 성공·모의 통과·미검증·실패**를 플랫폼별로 구분한다. 내부 검증 보고서·비밀 설정·대화 본문은 이 공개 저장소에 추가하지 않는다. GitHub Actions의 현재 커밋 결과를 함께 확인하며 이전 커밋의 녹색 상태를 새 버전의 근거로 삼지 않는다.

Participation replay includes 85 fixed combinations of the five modes and
17 synthetic multi-person scenarios through DiscordAdapter and NHS Engine. It
checks real mock-provider call counts, delivered messages, duplicate input,
actual bot IDs, human reply targets, name-only input, topic changes and personal
refusal. Unexpected intervention and missed expected responses are counted
separately. This is a deterministic contract evaluation, not a measurement of
live model quality or a real Discord-account integration result.

`npm run evaluate:participation`은 같은 11개 연속 다인 입력을 5개 모드에 재생하고 빈도, 기대/실제 발송 수, 판단 사유, 모델 호출 수와 로컬 p50/p95/최대 지연을 JSON으로 출력한다. 별도 `participation-replay` 시험의 85개 조합도 유지한다. 이름은 직접 호출이 되지 않는다. ALWAYS는 전용 채널의 유효한 사람 입력에 답하는 명시적 계약이므로 이름이나 사람 답글에 대한 일반 응답을 직접 호출이나 선택적 모드의 금지 개입으로 세지 않는다. 외부 모델 품질·인터넷 응답 시간은 이 결정론적 모의 결과에 포함하지 않는다.

`storage-recovery-integrated`은 동일 SQLite 형식(version 1)의 재오픈·반복 migrate가 기존 데이터와 미설정 LEGACY 참여 범위를 보존하는지 검사한다. 별도의 실제 디스크 백업 시험은 스냅샷 이후의 원문·기억·벡터·파일 삭제와 계정 해제를 최신 제한 이력으로 재적용한 뒤, 새 데이터 디렉터리의 재시작·색인 삭제·재구축·검색까지 검사한다. 임시 대화 원문은 백업에 들어가지 않는다. 이전 로컬 프로젝트 데이터의 import를 실행하는 절차가 아니다. 최신 제한 이력 파일을 분실하면 오래된 백업만으로 이후 삭제를 알아낼 수 없으므로 반드시 백업과 별도로 보존한다.

`npm run test:load`의 기본 부하는 3개 플랫폼 10개 방 × 20개 메시지다. Web은 실제 loopback HTTP 수락과 이력 조회를, Discord·Instagram은 실제 어댑터와 합성 수신자를 사용한다. 중복 요청 30건, Web ACK 유실 후 동일 ID 재시도, 공급자 실패 1건, 수신 전 네트워크 단절 1건, 수신 후 ACK 유실 1건과 지연을 주입한다. 정상 답변의 기대 수신 198건과 확인된 197건을 구별한다. 불확실한 외부 전송을 자동 재발송하지 않는다. 순서·방 간 모델 문맥·수신 대상·중복을 단언하며 지연 분포를 출력한다. Web 지연은 대기열 종료 후 이력 조회 시점의 상한이므로 네이티브 수신 시점과 직접 성능 비교하면 안 된다. 실제 외부 계정이나 인터넷 장애 시험이 아니다.

부하 도구의 Web 입력은 방별 HTTP 202 응답을 확인한 뒤 다음 입력을 제출한다. 서로 다른 방은 병렬이며 모델 완료를 기다리지 않으므로 실제 엔진 대기열에는 동시 작업이 쌓인다. 여러 TCP 연결에 같은 방 요청을 동시에 던져 발생하는 도착 순서 변화를 서버의 순서 위반으로 오인하지 않는다. 같은 서버와 HTTP 연결 풀을 재사용한 반복 배치도 검증한다.

`npm run test:soak`는 기본 1,805초 동안 같은 프로세스·현재 형식의 파일 SQLite·HTTP 연결 풀·네이티브 어댑터를 유지한다. 60초 주기로 위 200건 장애 부하를 반복하고 임시 엔진 폐기·실제 임시 파일 생성/삭제를 추가한다. 초기 예열 후 강제 GC로 JS 힙을 비교하고, 프로세스 자원 종류, 대기열·취소 표식·진행 구독·타이핑·입력 버퍼 ID·파일 수와 영속 감사/삭제 표식 수를 매회 출력한다. 감사 및 복구용 삭제 이력의 디스크 증가는 수명 누수와 구분한다. 종료 시 소유한 서버·어댑터·엔진·임시 디렉터리를 닫는다.

```sh
npm run test:soak
# 빠른 도구 확인만 필요할 때: 결과는 short_run_passed_not_long_run이다.
npm run test:soak -- --seconds=10 --interval=2
```

실제 경과 시간이 1,800초 미만이면 장시간 성공으로 표시하지 않는다. 예열 후 JS 힙 증가가 32MiB를 넘거나 대기 작업·구독·임시 파일이 남거나 Node 경고가 발생하면 실패한다. Discord 버퍼의 완료 ID 캐시는 최대 4,096개/60초이며 진행 중 ID는 별도로 보존한다. 20개 입력 또는 1,024개 동시 묶음에 도달하면 유실 없이 먼저 묶음을 확정한다. 영속 Inbox가 재시작·캐시 만료 후의 중복 처리를 계속 막는다. 강제 GC 없이 호출하면 비교 조건이 다름을 결과에 명시한다. 외부 계정·장치·인터넷 장시간 품질은 별도 검증이다.
