import type { IncomingEvent, Decision } from './types.js';
import type { Turn } from './engine.js';
import type { ParticipationMode } from './participation-modes.js';
export const directedToBot = (event: IncomingEvent) =>
  Boolean(
    event.mentioned ||
    event.mentionTargets?.includes(event.accountId) ||
    (event.replyAuthorId ? event.replyAuthorId === event.accountId : event.replyToBot),
  );
/** Narrow continuation evidence; names and mere temporal proximity are never signals. */
export function relatedFollowup(event: IncomingEvent, turns: Turn[], actorId: string, now: number) {
  if (event.otherTarget || event.bot || event.direct || event.mentioned || event.replyToBot)
    return false;
  const valid = turns
    .filter((turn) => !turn.deleted && turn.status === 'sent' && turn.expiresAt > now)
    .sort((a, b) => a.sequence - b.sequence);
  const last = valid.at(-1),
    previous = valid.at(-2);
  return Boolean(
    last?.role === 'assistant' &&
    previous?.role === 'user' &&
    (previous.actorId ?? previous.senderId) === actorId &&
    now >= last.at &&
    now - last.at < 90000 &&
    /^(?:그건|그거|그럼|그러면|그래서|이건|그 방법|아까 말한)/u.test(event.text.trim()),
  );
}
export interface Participation {
  enabled: boolean;
  participation: boolean;
  initiative: number;
  relevant: boolean;
  lastSpokeAt?: number;
  lastSpeakerWasBot?: boolean;
  imageConfirmation?: boolean;
  followup?: boolean;
  mode?: ParticipationMode | 'LEGACY';
  conversationContinuation?: boolean;
  automaticAllowed?: boolean;
  automaticReason?: string;
  autoDecision?: Decision;
}
export function decide(e: IncomingEvent, p: Participation, now: number): Decision {
  if (e.bot) return { action: 'ignore', reasonCode: 'bot_loop' };
  if (e.kind === 'system' || e.kind === 'reaction')
    return { action: 'ignore', reasonCode: 'non_message_event' };
  if (e.platform !== 'web' && e.senderId === e.accountId)
    return { action: 'ignore', reasonCode: 'self_event' };
  if (!p.enabled) return { action: 'ignore', reasonCode: 'paused' };
  if (e.kind === 'command') return { action: 'command', reasonCode: 'explicit_command' };
  if (p.mode === 'OFF') return { action: 'ignore', reasonCode: 'mode_off' };
  if (p.mode === 'ALWAYS' && !e.text.trim() && !e.attachments.length)
    return { action: 'ignore', reasonCode: 'empty_input' };
  const addressed = directedToBot(e) || p.imageConfirmation;
  if (p.automaticAllowed === false && !addressed && !e.direct)
    return { action: 'ignore', reasonCode: p.automaticReason ?? 'personal_opt_out' };
  if (p.mode === 'AUTO' && !addressed && !e.direct)
    return !e.otherTarget &&
      p.autoDecision &&
      ['ignore', 'react', 'reply'].includes(p.autoDecision.action)
      ? p.autoDecision
      : { action: 'ignore', reasonCode: e.otherTarget ? 'human_target' : 'autonomy_unavailable' };
  if (
    ['MENTION', 'CONVERSATION', 'AUTO'].includes(p.mode ?? '') &&
    !(addressed || (e.direct && p.mode !== 'MENTION')) &&
    !(p.mode === 'CONVERSATION' && p.conversationContinuation)
  )
    return { action: 'ignore', reasonCode: 'direct_call_required' };
  const direct = e.direct || addressed;
  const always = p.mode === 'ALWAYS';
  const continuation =
    p.mode === 'CONVERSATION'
      ? p.conversationContinuation
      : p.participation && p.followup && !e.otherTarget;
  if (
    !direct &&
    !always &&
    !continuation &&
    (e.otherTarget ||
      !p.participation ||
      p.initiative < 70 ||
      !p.relevant ||
      p.lastSpeakerWasBot ||
      now - (p.lastSpokeAt ?? -Infinity) < 600000)
  )
    return { action: 'ignore', reasonCode: 'listen' };
  if (!p.imageConfirmation && /^(고마워|감사합니다|확인|ㅇㅋ|thanks|ok)[.!\s]*$/iu.test(e.text))
    return { action: 'react', reasonCode: 'acknowledgement' };
  return {
    action: 'reply',
    reasonCode: always
      ? 'mode_always'
      : direct
        ? 'direct'
        : continuation
          ? 'conversation_followup'
          : 'relevant_followup',
  };
}
