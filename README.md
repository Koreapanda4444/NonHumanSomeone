# Non-Human Someone

**Non-Human Someone (NHS)**는 소유자와 초대된 사용자를 위한 자체 호스팅 AI 캐릭터 대화 앱이다. 공통 **NHS Engine**을 Web·Discord·Instagram 어댑터가 사용하며, 기본 캐릭터는 가상의 인물 **희수**다. MIT 라이선스로 제공한다.

Web에서는 개인·그룹·임시 대화, 캐릭터 편집과 버전 관리, 출처가 있는 기억의 승인·정정·삭제, 계정 연결과 항목별 공유, 동의한 예약 알림을 관리한다. 텍스트 공급자는 OpenAI·Gemini·OpenRouter·설치된 Ollama·독립 OpenAI 호환 엔드포인트 중 직접 선택한다. 이미지와 음성은 별도 설정하며 기본값은 꺼짐이다.

## 빠른 실행

Node.js **24.17 이상**, npm, FFmpeg를 설치한다. 최초 실행은 외부 인증이나 유료 호출이 없는 `mock` 공급자를 사용한다.

```sh
npm ci --ignore-scripts
cp .env.example .env
chmod 600 .env
npm run build
npm run doctor
npm start
```

`http://127.0.0.1:3000`에 접속하고 `.data/bootstrap-code`의 코드를 읽어 최초 소유자 계정을 만든다. 비밀번호는 12–256자다. 이후 사용자는 소유자가 만든 만료되는 초대로 등록한다. `.env`의 `HOST`, `PORT`, `WEB_ORIGIN`을 바꾸면 실제 접속 주소와 Origin을 함께 맞춘다. Windows에서는 파일 복사와 접근 권한 설정을 운영체제 방식으로 수행한다.

별도 터미널에서 `npm run console`로 모의 대화도 할 수 있다. `/quit`으로 종료한다. 콘솔은 `.data/console.sqlite`를 사용하고 같은 데이터 디렉터리의 서버와 동시 실행하지 않는다. `NHS_CONSOLE_DB`로 별도 경로를 지정할 수 있다.

## 사용과 연동

- [화면과 대화·기억 사용법](docs/user-guide.md)
- [공통 엔진과 패키지 구조](docs/architecture.md) · [HTTP API](docs/api.md)
- [모델 공급자 계약](docs/providers.md) · [표현 범위와 제한](docs/content.md)
- [개인 서버 실행·전환·복귀](ops/self-hosting.md)
- [Discord](ops/discord.md) · [Instagram](ops/instagram.md) · [이미지·음성](ops/voice.md)
- [설정·모델·참여 모드·문제 해결](ops/configuration.md) · [백업과 삭제 이력 복구](ops/backup-restore.md)
- [무발송 점검과 실계정 검증 절차](ops/integration-checks.md)
- [검증 명령과 실연동 점검 범위](docs/testing.md) · [변경 기록](CHANGELOG.md)

운영용 Web과 관리자 API는 기본 로컬 주소 또는 사설 접근으로 사용한다. Instagram을 위한 공개 경로는 webhook과 만료되는 단일 미디어 링크만 제공한다. 기존 운영 서버나 봇을 자동으로 변경하지 않는다. 새 봇 토큰과 기존 토큰의 동시 사용을 피하고 전환 순서를 직접 확인한다.

## 구현과 검증 범위

| 구성       | 제공 기능                                                   | 검증 범위                                                             |
| ---------- | ----------------------------------------------------------- | --------------------------------------------------------------------- |
| NHS Engine | 방별 순서·중복 제거·예산·기억 격리·진행 상태·발송 기록      | 합성 데이터 자동 시험, 장애 주입, 실제 프로세스 종료·재시작           |
| Web        | 초대 인증·대화·파일·캐릭터·기억·설정·운영 화면              | 로컬 HTTP 및 실제 Chromium 자동 조작, 모바일 뷰포트                   |
| Discord    | 허용 목록 채널·DM·스레드·명령·분할 발송·첨부·동의 기반 음성 | SDK 실행 경로와 모의 전송 계약; 실제 계정·게이트웨이·음성 장치 미검증 |
| Instagram  | 공식 webhook 서명·수신 계정 구분·중복 제거·응답 시간 범위   | 모의 HTTP 왕복; Meta 권한·테스트 계정·실제 발송 미검증                |
| 외부 생성  | 공급자별 텍스트·이미지·STT·Realtime TTS                     | 요청/응답 계약 모의 시험; 실제 모델 접근·결제·품질 미검증             |
| 저장       | SQLite·로컬 파일·선택형 S3·삭제 이력·백업 복구              | 로컬 실제 파일·DB·복구 및 S3 계약 시험; 실제 S3 계정 미검증           |

모의 통과는 외부 계정 권한이나 실제 모델의 한국어 응답 품질을 입증하지 않는다. 내용 분류는 기본 어휘 규칙이며 의미 기반 안전성이나 공인 등급을 보장하지 않는다. 플랫폼은 공급자·서비스 자체 정책도 준수해야 한다. 현재 표현 범위는 0·12·15·17만 지원한다.

## 개발 검증

```sh
npm run lint
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:web
npm run instagram:check
npm run integration:check
npm run test:baseline
npm run cutover:rehearse
```

검증은 실제 계정이나 운영 데이터를 필요로 하지 않는다. GitHub Actions는 lint·테스트·빌드·브라우저 검증을 실행한다. 이미 설치된 Chromium을 사용할 때는 `CHROMIUM_PATH`를 지정할 수 있다.

코드는 `apps/`, `packages/`, `characters/`, 합성 시험은 `tests/`에 있다. `.env`, `.data`, 인증 정보, 개인 대화, 내부 기획서와 개발 보고서는 공개 저장소에 포함하지 않는다. 빌드 산출물은 `npm run build`로 재생성한다.

새 일반 Discord 채널의 기본 모드는 CONVERSATION, 허용 DM은 ALWAYS다. OFF·MENTION·CONVERSATION·AUTO·ALWAYS를 방별로 선택하고 이름·별명을 호출어로 사용하지 않는다. 설정이 없는 기존 방은 LEGACY 동작을 보존한다. 개인별 선호와 기억은 캐릭터·플랫폼·수신 계정·방의 범위로 구분한다. 계정 연결만으로 기억이 공유되지 않는다. 실제 계정 점검과 운영 배포는 별도 작업이다.
