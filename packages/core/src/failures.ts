import type { Engine, Turn } from './engine.js';
import { eventKey, type IncomingEvent } from './types.js';
export function failureText(code?: string) {
  if (code === 'context_limit')
    return '선택한 모델의 문맥 한도에 필수 설정과 현재 요청을 담을 수 없어. 더 큰 문맥의 모델을 선택하거나 요청을 나눠줘.';
  if (code === 'protected_text_limit')
    return '링크나 코드 한 줄이 이 플랫폼의 메시지 길이를 넘었어. 파일 첨부로 나누거나 더 짧은 답변을 요청해줘.';
  if (code === 'interrupted_generation')
    return '서비스가 재시작되어 이 요청을 중단했어. 자동으로 다시 보내지 않았어.';
  if (code === 'billing')
    return 'AI 공급자의 결제 또는 잔액 문제로 답변할 수 없어. 관리자에게 확인을 부탁해줘.';
  if (code === 'authentication') return 'AI 공급자의 인증 설정을 확인해야 해. 관리자에게 알려줘.';
  if (code === 'quota_exceeded') return '설정한 사용량 또는 비용 예산에 도달했어. 한도를 확인해줘.';
  if (code === 'quota_cost_unknown' || code === 'quota_usage_unknown')
    return '미확인 사용량이나 단가가 있어 남은 예산을 안전하게 계산할 수 없어. 설정과 호출 기록을 확인해줘.';
  if (code === 'daily_limit') return '오늘의 호출 한도에 도달했어. 나중에 다시 말해줘.';
  if (code === 'rating_input' || code === 'rating_output')
    return '이 대화의 표현 범위 안에서 요청을 바꿔줘.';
  return '지금 답변을 만들지 못했어. 잠시 후 다시 말해줘.';
}
export async function sendFailure(
  engine: Engine,
  event: IncomingEvent,
  turn: Turn,
  send: (text: string) => Promise<string | void>,
) {
  if (
    turn.status !== 'failed' ||
    ![
      'generation_failed',
      'protected_text_limit',
      'billing',
      'authentication',
      'daily_limit',
      'quota_exceeded',
      'quota_cost_unknown',
      'quota_usage_unknown',
      'context_limit',
      'invalid_response',
      'rating_input',
      'rating_output',
    ].includes(turn.reasonCode ?? '') ||
    !engine.deliveryAllowed(turn)
  )
    return;
  const text = failureText(turn.reasonCode),
    id = turn.id + ':error';
  engine.outbox.enqueue(
    {
      actionId: id,
      sourceEventId: eventKey(event),
      destination: { platform: event.platform, accountId: event.accountId, roomId: event.roomId },
      kind: 'text',
      payloadRef: turn.id,
      policyVersion: turn.policyVersion ?? 1,
    },
    text,
  );
  await engine.outbox.dispatch(
    id,
    () => send(text),
    () => engine.deliveryAllowed(turn),
  );
}
