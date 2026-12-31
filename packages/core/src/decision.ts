import type { IncomingEvent, Decision } from './types.js';
export interface Participation {
  enabled: boolean;
  participation: boolean;
  initiative: number;
  relevant: boolean;
  lastSpokeAt?: number;
  lastSpeakerWasBot?: boolean;
  imageConfirmation?: boolean;
}
export function decide(e: IncomingEvent, p: Participation, now: number): Decision {
  if (e.bot) return { action: 'ignore', reasonCode: 'bot_loop' };
  if (!p.enabled) return { action: 'ignore', reasonCode: 'paused' };
  if (e.kind === 'command') return { action: 'command', reasonCode: 'explicit_command' };
  const direct = e.direct || e.mentioned || e.replyToBot || p.imageConfirmation;
  if (
    !direct &&
    (e.otherTarget ||
      !p.participation ||
      p.initiative < 70 ||
      !p.relevant ||
      p.lastSpeakerWasBot ||
      now - (p.lastSpokeAt ?? -Infinity) < 600000)
  )
    return { action: 'ignore', reasonCode: 'listen' };
  if (/^(고마워|감사합니다|확인|ㅇㅋ|thanks|ok)[.!\s]*$/iu.test(e.text))
    return { action: 'react', reasonCode: 'acknowledgement' };
  return { action: 'reply', reasonCode: direct ? 'direct' : 'relevant_followup' };
}
