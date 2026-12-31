import type { AutonomyInput } from './autonomy.js';
import { directedToBot } from './decision.js';
/** Structured recipients take precedence; text names never identify a recipient. */
export function conversationTarget(input: Pick<AutonomyInput, 'event' | 'context' | 'now'>): {
  kind: 'bot' | 'human' | 'open';
  reasonCode: string;
} {
  const { event, context, now } = input;
  if (directedToBot(event)) return { kind: 'bot', reasonCode: 'structured_bot_target' };
  if (
    event.otherTarget ||
    (event.replyAuthorId && event.replyAuthorId !== event.accountId) ||
    event.mentionTargets?.some((id) => id !== event.accountId)
  )
    return { kind: 'human', reasonCode: 'structured_human_target' };
  const latest = context.history.filter((turn) => turn.role === 'user').at(-1);
  if (latest && latest.speakerId !== context.speakerId && now - latest.at <= 30000) {
    const responded = context.history
      .slice(context.history.indexOf(latest) + 1)
      .some((turn) => turn.role === 'assistant');
    const addressedHuman =
      latest.replyAuthorId === event.senderId || latest.mentionTargets?.includes(event.senderId);
    const questionAnswer =
      !responded && /[?？]|(?:누가|뭐|어디|어떻게|언제|왜|혹시)/u.test(latest.text);
    if (addressedHuman || questionAnswer)
      return { kind: 'human', reasonCode: 'human_question_answer' };
  }
  return { kind: 'open', reasonCode: 'open_conversation' };
}
