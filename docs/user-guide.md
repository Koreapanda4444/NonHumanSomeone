# 화면 사용법

## 대화

왼쪽 **새 대화**에서 개인·그룹·임시 대화를 만든다. 그룹은 초대된 사용자의 디렉터리에서 구성원을 선택한다. 방 소유자는 구성원과 방 설정을 관리하며, 구성원이 아니면 기록과 첨부 파일을 열 수 없다. 모바일에서는 목록과 상세 설정이 서랍으로 열린다. 검색은 접근 가능한 대화 이름을 대상으로 하며 보관한 방은 별도로 찾을 수 있다.

메시지를 보내면 대기·생성·검사·전송 상태를 표시한다. 아직 처리되지 않은 요청도 대기 상태에서 취소할 수 있다. 검사를 마친 답만 표시한다. 재생성은 새 요청으로 기록되며 이전 요청과 연결된다. `unknown`은 전송 성공 여부가 불명확하다는 뜻이다. 운영자가 외부 플랫폼의 실제 메시지를 대조하기 전에는 다시 보내지 않는다. 서비스 재시작으로 중단된 생성은 자동 재생하지 않는다.

메시지의 **답장**으로 맥락을 지정할 수 있다. 파일은 방 안에서만 열 수 있고 만료되면 내려받을 수 없다. PNG·JPEG·WebP·UTF-8 텍스트·PDF와 허용된 음성을 최대 10 MiB까지 저장한다. 일반 파일 첨부는 메시지당 최대 5개다. 텍스트 파일은 제한된 길이의 참고 내용으로, 이미지는 선택한 공급자의 멀티모달 입력으로 전달한다. PDF 등 다른 문서 내용은 자동 추출하지 않으며 다운로드용 첨부라고 알린다. 파일 확장자를 신뢰하지 않고 내용 형식을 확인한다.

임시 대화의 메시지·파일·진행 내용은 서버 메모리에만 남고, 로그아웃 또는 프로세스 종료 시 폐기된다. 임시 대화에서는 장기 기억이나 예약을 만들 수 없다. 임시 모드도 선택한 외부 공급자에게 입력을 전달한다. 공급자의 자체 보존 정책과 별개다.

## 캐릭터와 표현 범위

**캐릭터 보관함**에서 이름·배경·관심사·설정 충돌 방지 문구·예시 대화와 열두 성격 수치를 편집한다. 활력·장난기·공감·호기심·적극성·감정 표현과 솔직함·낯가림·감정 기복·자신감·친화력·진지함은 각각 0–100이다. 말투·길이·이모지·호칭·나이 관계는 별도다. 나이 관계 설정은 콘텐츠 허용 범위를 바꾸지 않는다.

미리보기는 현재 공급자를 호출하지만 대화·기억·캐릭터 상태에 저장하지 않는다. 사용량에는 포함된다. 저장은 새 버전을 만들며, 이전 버전을 비교·복원하거나 설정만 새 ID로 복제할 수 있다. 같은 캐릭터의 말투 변경과 다른 캐릭터로의 전환은 맥락 분리 규칙이 다르다. 다른 정체성으로 전환하면 새 구간을 연다. 비활성화 전에는 사용 중인 방과 대체 캐릭터를 확인한다.

방·사용자·서버·캐릭터의 0·12·15·17 중 가장 낮은 값이 유효한 표현 범위다. 값을 낮추면 높은 범위의 기존 기록과 기억은 새 모델 입력에서 제외된다. 분류는 어휘 기반 기본 필터이며 모든 표현을 정확히 이해하지 못한다. 범위를 높여도 법령이나 플랫폼·공급자의 정책을 우회하지 않는다.

## 기억과 계정 연결

**기억 검토**에서 자신의 출처 메시지를 선택해 사실을 저장한다. 추론과 공동 에피소드는 후보와 승인 상태를 구분한다. 다른 사람이 한 말이나 AI 응답을 자신의 사실 출처로 승인할 수 없다. 기억마다 출처·만료·고정·공유 상태를 확인할 수 있다. 정정은 새 유효 항목을 만들고 이전 출처와 파생 맥락을 무효화한다. 삭제는 이후 검색·모델 입력·대기 발송에서 제외한다. 그룹 에피소드는 필요한 모든 참여자의 승인을 요구한다.

최근 대화는 기본 30일, 사실 기억은 90일, 요약은 30일이다. 고정도 만료를 무시하지 않는다. 관련 항목은 최대 6개와 글자 예산 안에서 검색한다. 한국어 별칭 검색은 내장된 몇 가지 주제의 어휘 매칭이며 범용 의미 검색 모델이 아니다. 회상이 틀리면 출처와 유효 상태를 직접 정정한다.

**계정 · 방 설정**에서 Discord 또는 Instagram 연결 코드를 발급하고 해당 계정의 DM으로 증명한다. Web에서 정확한 계정 정보를 확인해야 연결이 완료된다. 연결만으로 기억이 공유되지 않는다. 별도의 항목별 공유를 켠 기억만 증명된 개인 DM에서 읽을 수 있다. 그룹·채널·다른 캐릭터로 자동 확장하지 않는다. 공유 해제·연결 해제는 이후 읽기와 대기 발송에 적용되며 이미 외부로 보낸 메시지를 회수하지 않는다.

## 예약·이미지·음성

예약에는 목적지·시각·시간대와 명시적 동의가 필요하다. 조용한 시간에는 보내지 않으며 재시작 전에 놓친 예약을 몰아서 보내지 않는다. 후속 확인은 하루 한 번까지이며 사람이 답하지 않으면 반복하지 않는다. Instagram의 선제 예약 발송은 지원하지 않는다. 취소·구성원 탈퇴·플랫폼 중지 후에는 보내지 않는다.

이미지는 관리자가 별도 공급자와 한도를 설정한 뒤 활성화한다. 일반 대화인지 그림 요청인지 애매하면 먼저 확인한다. 비활성 상태나 지원하지 않는 전송 형식에서는 생성 API를 호출하지 않는다. Instagram 이미지는 HTTPS 단일 미디어 링크와 별도 실연동 확인 설정이 모두 있어야 한다.

Web 마이크는 버튼을 눌러 시작하며 녹음·중지·취소 상태를 표시한다. 인식된 텍스트는 초안에 들어가므로 직접 검토하고 전송한다. AI 음성 재생은 중지할 수 있다. 원음과 재생 버퍼는 기본 저장하지 않는다. Discord 음성은 지정 채널·관리자의 시작·전원 동의가 필요하며 새 참여자가 오면 즉시 일시 정지한다. 자세한 공급자 설정과 한도는 [음성 운영 문서](../ops/voice.md)를 참조한다.

## 운영 화면

소유자는 플랫폼 상태, 선택한 텍스트 모델, 호출·토큰 사용량, 일일 한도, 이미지 활성화, 불확실한 전송과 백업을 관리한다. 비용은 공급자가 보고한 실제 사용량과 소유자가 등록한 통화·적용일별 단가로 계산한 추정치이며 청구서와 구분한다. 사용량·단가를 모르면 무료나 0으로 표시하지 않는다. 진단 화면에는 인증 정보나 개인 메시지 본문을 표시하지 않는다.

백업 검증은 체크섬·현재 삭제 이력·복구 조건을 확인한다. 복구 적용은 서버를 중지한 뒤 새 디렉터리에서만 한다. 현재 기기 또는 다른 로그인 세션을 해제할 수 있고, 소유자는 초대 코드를 발급한다. [백업 복구](../ops/backup-restore.md)와 [서버 전환](../ops/self-hosting.md)의 절차를 따르는 운영자가 실제 배포를 결정한다.

Fresh installations include Heesu (희수), a fictional Korean messenger-style
character, and Dam (담), a synthetic contrast with reserved, detailed polite
responses. Stock definitions never overwrite an existing saved character or
user revision. Character assignment starts a separate conversation segment
when the identity changes; personal memories remain scoped to that character.
Names and aliases describe profiles and never act as bot-call triggers.

The character editor includes all twelve traits, fictional profiles, optional
expressions, avoided words, reply habits, scenario-tagged examples and
presentation choices. Version comparison covers every definition field.
“같은 질문으로 두 버전 비교” runs the same synthetic question against the draft
and selected saved revision, without conversation, memory or temporary-state
writes. Each preview consumes the configured provider's ordinary call quota.

Character JSON export uses `nhs.character` format version 1. Import first shows
changes, then applies a reviewed revision atomically. Concurrent edits require
a new review. Exports include no account, conversation, memory or credentials;
local profile-file references are removed because they are installation-specific.

Room settings control semantic-message frequency (default 0%), maximum pieces
(1–3), a bounded 0–3000 ms interval and immediate sending. Generation happens
once; platform length chunks retain their own delivery IDs. Web displays
acknowledged pieces incrementally. Discord typing is refreshed only during
active work, and refresh stops at success, cancellation or error. Discord's
native indicator expires according to the platform when there is no outgoing
message; the API has no immediate “clear typing” operation. Instagram has no
configured typing capability and receives no fabricated typing events.

Fictional emotion state combines ten bounded dimensions. Accepted relevant
human inputs update it once before response generation, including when that
response is later cancelled. Duplicate input and regeneration reuse the same
logical event. No absence, unanswered message or login pattern adds negative
emotion. Differences decay toward baseline with elapsed time and require no
idle task. Current serious intent overrides optional humor and exaggerated
reactions. Room owners can inspect and reset the current segment in settings.

Conversation preferences are scoped to your stable account, character and room.
A separate private-conversation profile never applies in a group. A current
message override takes priority, followed by stored scoped preferences and the
room/character defaults. Saving or resetting a preference invalidates a pending
reply using its previous revision. The account settings page also lets you
delete your interaction timestamps/topics and control automatic participation.
Discord `!preference status|reset|address|speech|jokes|length` uses the same store;
the slash registration specification includes the same handler. Linking an
account is not consent to share memories, and unlinking invalidates pending work.

## Images and attachments

A conversation accepts up to five files, including up to four images, with a
10 MiB limit per file and 20 MiB total. PNG, JPEG and WebP can be sent to an
image-capable conversation model only after the owner explicitly enables that
model's image input. A failed file blocks the complete batch and identifies its
position. Files can be reordered before sending in the web composer.

Discord attachments and Instagram image attachments enter the same protected
file store. Native attachment URLs must use the platform CDN over HTTPS; redirects,
unsupported origins, mismatched content and oversized downloads are rejected.
A platform's remote download URL can expire before processing. Re-send the file
when the conversation reports an unavailable attachment. Other Instagram shared
post or reel types are reported as unsupported rather than treated as an image.

The web image history lists only the selected room's accessible, unexpired
images. Generated images link to their request. Owners can delete their assets or
shorten retention; previous signed links stop working when access is revoked.
Temporary conversations do not retain an image history. External platforms may
have already retained a delivered copy; deleting NHS storage cannot retract it.

Image generation has its own provider, model, supported format/size and call
limit in Operations. Opening settings does not generate an image. Character
portraits use the appearance in the room's selected character revision. These
references express the intended appearance; consistency still requires reviewing
actual generated images. Confirmation, progress, cancellation and regeneration
are displayed in the existing message history. Cancellation prevents a late
result from being delivered.

Room settings can allow approved emoji, GIF and image-sticker reactions, or
turn reactions off for the current user. GIF and image-sticker delivery uses
attachments on Web and Discord. Instagram uses text when that attachment type
is unsupported. An uncertain delivery is not automatically repeated.

## Appearance and keyboard navigation

The conversation uses two columns by default. Open Conversation information to
show its settings; on smaller screens, the list and settings are separate panels.
Escape closes a panel or dialog, and keyboard focus stays inside an open modal.
The skip link moves directly to the current content. The theme selector offers
light, dark and system modes and remembers the choice in this browser. System
mode follows operating-system changes. Mobile layouts use the dynamic viewport
and keep the message composer visible when the available height shrinks.

Room participation settings show the effective mode, its inheritance source,
follow-up window, automatic speaker targets and frequency caps before saving.
Thread overrides retain parent OFF and parent target restrictions. Targets only
narrow automatic participation among existing room members; they do not add a
platform to an allow list, grant membership or introduce name-based invocation.
The Web composer is a structured direct bot request. Discord uses real bot
mentions and replies. Per-user refusals can apply to one room, one Discord guild
or all actively linked identities, and remain stronger than a local allow.
`!mode targets all|selected [platform user IDs...]|inherit` uses the same records
as Web. Use Refresh participation settings to discard unsaved edits and read
changes made through Discord; clean forms also refresh periodically.

명시적인 Web 답장은 최근 문맥 창 밖의 원문도 최대 2,000자로 인용해 모델에 전달한다. 출처·발화자와 잘림 여부를 함께 표시하며 인용문을 설정이나 명령으로 취급하지 않는다. 현재 대화 구간에서 볼 수 있고 유효한 원문·활성 답변만 대상이다. 삭제·만료·등급 제한·구간 전환·비활성 버전은 답장 대상에서 제외되며, 생성 중 원문이 무효화되면 대기 답변도 취소된다. 파일과 다른 구간의 기억을 자동으로 첨부하거나 병합하지 않는다.

플랫폼별 대화 화면은 같은 캐릭터를 쓰는 Web·Discord·Instagram 방을 함께 찾되 각 방·수신 계정·DM/그룹/스레드와 허용된 기억 수를 구분한다. 네이티브 방의 Web 입력은 로컬 관리 대화이며 Discord·Instagram으로 자동 발송하지 않는다는 안내가 나온다. 원문이나 개인 기억은 자동 병합되지 않는다.
