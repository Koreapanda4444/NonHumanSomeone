# 독립 연동 점검

기본 `npm run integration:check`는 Web·Discord·Instagram·텍스트·이미지·음성·로컬 모델의 결과 양식을 출력한다. **네트워크·계정 읽기·발송·유료 호출을 하지 않는다.** 필수 조건이 없으면 `unverified`이며 종료 코드 0도 실연동 성공을 뜻하지 않는다. `failed`가 있으면 종료 코드 1이다. 실제 계정은 별도의 테스트 봇·테스트 계정·동의한 테스트 수신자만 사용한다. 운영 서버나 기존 봇의 설정을 이 도구가 바꾸지 않는다.

결과를 비공개 파일에 리디렉션하고 커밋·버전·실행 조건을 함께 남긴다. `ops/integration-result.example.json`은 수동 장치/네이티브 검사를 포함한 양식이다. 인증값·쿠키·원문·개인 정보를 저장하거나 공개 저장소에 넣지 않는다. `targetFingerprint`는 선택한 NHS 테스트 서버를 구별하는 해시다. CLI가 확인하지 못하는 실제 수신·이미지 품질·장치 상태를 `passed`로 채우지 않는다.

## 도구 사용

```sh
npm run build
npm run integration:check
npm run integration:check -- --component=web --target=http://127.0.0.1:3000
```

Web은 `/ready`를 읽고 `partial`로 표시한다. 브라우저와 대화 왕복 성공까지 의미하지 않는다. 다른 영역의 구성 확인은 지정한 NHS 서버의 소유자 API를 사용한다. 해당 테스트 서버에 로그인한 **본인의** `nhs=쿠키값` 한 줄을 로컬 비공개 파일(0600)에 보관해 지정한다. URL·명령줄에 쿠키를 넣지 않는다. Netscape 쿠키 저장 형식은 지원하지 않는다. 서버 주소는 인증 정보와 경로가 없는 HTTPS 루트 또는 loopback HTTP 루트여야 하며 리디렉션을 따르지 않는다.

```sh
npm run integration:check -- --component=text --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie
npm run integration:check -- --component=text --mode=mock --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie --model=runtime-text
```

`inspect`는 구성·목록만 읽는다. `mock`은 기존 소유자 진단 API의 모의 경로를 실행하며 실제 공급자 인증을 확인하지 않는다. `live`와 `mock`은 한 영역씩 실행한다. 실제 모델 검사에는 `--mode=live --allow-call --model=카탈로그ID`를 모두 지정한다. 서버의 사용량·예산과 지원 기능 검사를 그대로 사용한다. 모델의 별칭은 운영 화면의 모델 카탈로그 또는 검사 결과의 목록에서 확인한다.

```sh
npm run integration:check -- --component=text --mode=live --allow-call --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie --model=runtime-text
npm run integration:check -- --component=image --mode=live --allow-call --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie --model=runtime-image
npm run integration:check -- --component=local --mode=live --allow-call --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie --model=ollama-selected --task=text
npm run integration:check -- --component=voice --mode=live --allow-call --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie --model=runtime-tts --task=tts --room=테스트방ID
```

음성 STT는 `--task=stt --model=runtime-stt --room=테스트방ID --media=업로드한음성UUID`가 필요하다. 본인이 접근 가능한 그 방의 테스트 음성만 사용한다. TTS는 검사 문장의 생성 바이트를 확인하며 재생 장치와 음질을 검증하지 않는다. 이미지 검사도 생성 형식·바이트 확인이며 외형 일관성과 플랫폼 전달은 별도다. 로컬 검사는 Ollama 모델만 허용하며 설치·다운로드하지 않는다. 텍스트/임베딩 중 해당 카탈로그가 지원하는 작업을 지정한다.

실제 호출 결과가 불명확하면 자동 재시도하지 않는다. 결과의 `requestId`와 운영 화면의 진단 기록을 먼저 대조한다. 같은 검사를 확인할 때 `--request-id=기존UUID`를 유지하면 기존 중복 요청 보호를 사용한다. 다른 UUID는 새로운 유료 호출일 수 있다. 실제 응답 본문·이미지·오디오는 이 결과 양식에 보존하지 않는다.

## 영역별 절차와 통과 기준

| 영역      | 독립 절차                                                                                                                 | 실제로 통과하려면                                                                                                 | 도구/모의 결과만으로 확인하지 못하는 것                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Web       | 별도 DATA_DIR, mock, 외부 플랫폼 OFF로 시작 → 최초 등록 → 개인 방 대화 → 설정 저장 → 재시작 → 재로그인                    | 답변·설정 유지, 첨부/검색/취소/편집/버전 선택과 접근 거절을 브라우저에서 확인                                     | 인터넷 배포, 실제 휴대폰 키보드, 다른 사용자 기기                                 |
| Discord   | 별도 테스트 봇의 허용한 채널·DM·스레드에서 실제 봇 멘션/답글, `!help`, `!status`, `!mode` 실행                            | 실제 메시지 ID·대상·순서 대조, 모드 OFF/개인 거부/미허용 채널 무발송, 역할 철회 후 명령 거절, 연결 복구 후 중복 0 | 로컬 상태의 connected 표시만으로 채널 권한이나 송수신 성공을 증명하지 못함        |
| Instagram | 아래 읽기 진단 → 테스트 계정의 새 DM 서명 webhook 확인 → 지정 수신자에만 응답 → 이미지 수신/보존/허용 송신 확인           | 수신 이벤트 ID·실제 계정/수신자·원격 발송 ID·응답 시간 범위를 대조, 중복 재수신 무발송                            | 계정 읽기는 앱 권한 전체·공개 webhook·이미지 송수신을 증명하지 못함               |
| 텍스트    | 명시적 실제 진단 호출, 이후 동의한 테스트 방에서 최소 대화                                                                | 공급자·모델·사용량·오류·취소 확인, 한국어 출력 품질 직접 검토                                                     | mock 성공과 정상 HTTP 응답은 품질·청구 정확성의 보장이 아님                       |
| 이미지    | 명시적 생성 진단 후 테스트 방에서 가상 캐릭터 외형/일반 생성·확인·취소/늦은 결과 차단                                     | 실제 이미지 형식·화면·원격 수신자 도착·반복 외형 일관성 확인                                                      | 생성 바이트 확인은 이미지의 시각적 일관성·외부 전달 성공이 아님                   |
| 음성      | STT/TTS 검사, Web 실제 마이크 허용/거부/취소/재생 중지, 지정 Discord 음성 채널의 전원 동의/새 참가자/철회/재접속/끼어들기 | 실제 장치 인식·출력·한국어 품질, 동의 전 처리 0·입장/철회 즉시 정지·발화 순서 확인                                | 합성 MediaRecorder·가짜 벡터·음성 바이트는 마이크·게이트웨이 품질을 증명하지 못함 |
| 로컬 모델 | 운영 화면에서 설치된 모델 목록 읽기 → 선택 → 명시적 text/embedding 진단 → 취소·미설치 상태 확인                           | 실제 설치된 로컬 모델의 추론/차원·대상·중단·범위 격리 확인                                                        | HTTP 계약 모의 성공은 모델 설치나 실제 추론 성공이 아님                           |

Discord CLI 구성 점검은 `--component=discord --target=... --cookie-file=...`로 서버가 보고한 연결 상태만 읽는다. 실제 봇에 접속하거나 메시지를 보내지 않는다. 슬래시 명령 등록은 별도 테스트 애플리케이션·길드를 명시한 `npm run discord:register`의 수동 작업이며 기본 검사·CI에서 실행하지 않는다. 실제 Discord 음성은 `ops/voice.md`의 동의·허용 채널 절차를 따른다.

## Instagram 읽기와 발송 분리

```sh
npm run instagram:check
npm run integration:check -- --component=instagram --mode=mock --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie
npm run integration:check -- --component=instagram --mode=live --allow-read --target=http://127.0.0.1:3000 --cookie-file=/private/nhs-test-cookie
```

마지막 명령은 지정 NHS 서버에 설정된 계정의 제한된 읽기 진단이며 메시지를 보내지 않는다. 오프라인 CLI의 계정 읽기는 `INSTAGRAM_LIVE_TEST=true`와 계정·토큰·명시적 Graph 버전을 설정한 후 `npm run instagram:check -- --live`다. 실제 응답 발송은 테스트 서버를 중지하고 별도 테스트 DATA_DIR와 동의한 `INSTAGRAM_TEST_RECIPIENT`, 최근 실수신 webhook의 메시지 ID를 확인한 뒤에만 다음 절차를 사용한다.

```sh
npm run instagram:check -- --live --send --inbound=실제테스트수신메시지ID
```

`--send`만 주면 실패한다. 이 CLI는 기존 outbox·독점 잠금과 시간 범위를 사용한다. 실제 수신자의 앱에서 도착한 답변과 원격 ID를 대조한 결과를 비공개 양식에 추가한다. `INSTAGRAM_IMAGES_VERIFIED=true`는 운영자의 선언이며 이 설정만으로 실제 권한이 검증된 것은 아니다. webhook 공개 경로·이미지 만료 링크·사용자 동의·플랫폼의 현재 정책은 별도로 확인한다.
