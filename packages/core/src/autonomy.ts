import { answerContext } from './answer-context.js';
import { topicSignal, type TopicSignal } from './topic.js';
import type { Style } from './style.js';
import type { IncomingEvent, Decision } from './types.js';
import type { Room } from './ports.js';
import type { Character } from './characters.js';
import type { Repository } from './ports.js';
import type { Rating } from './types.js';
import type { Turn } from './engine.js';
import { recent } from './history.js';
import { actorFor, isMember } from './scopes.js';
import { terms } from './search.js';
import { permitted } from './policy.js';
export interface ParticipationContext {
  speakerId: string;
  reply: { messageId?: string; authorId?: string; toBot: boolean; toOther: boolean };
  history: {
    id: string;
    role: 'user' | 'assistant';
    speakerId: string;
    text: string;
    at: number;
    replyAuthorId?: string;
    mentionTargets?: string[];
  }[];
  recentSpeakers: string[];
  elapsedSinceHumanMs: number | null;
  elapsedSinceBotMs: number | null;
  humanMessagesPerMinute: number;
  currentTerms: string[];
  topicTerms: string[];
  topic: TopicSignal;
  scope: {
    roomId: string;
    segment: string;
    characterId: string;
    revision: number;
    policyVersion: number;
    permissionVersion: number;
    cap: Rating;
  };
}
export function participationContext(
  store: Repository,
  event: IncomingEvent,
  room: Room,
  character: Character,
  now: number,
  cap: Rating,
): ParticipationContext {
  const actor = actorFor(store, event);
  if (!isMember(store, room.id, actor) || !permitted(event.text, cap))
    throw Error('Participation scope unavailable');
  const turns = recent(answerContext(store, store.list<Turn>('turns')), room, now, cap, 20).filter(
    (turn) => turn.at <= now,
  );
  const excluded = new Set([
    ...terms(character.name),
    ...terms(character.id),
    ...character.aliases.flatMap((alias) => [...terms(alias)]),
  ]);
  const scopedTerms = (text: string) =>
    [...terms(text)].filter((term) => !excluded.has(term)).slice(0, 30);
  const humans = turns.filter((turn) => turn.role === 'user'),
    bots = turns.filter((turn) => turn.role === 'assistant');
  const history = turns.map((turn) => ({
    id: turn.id,
    role: turn.role,
    speakerId: turn.actorId ?? turn.senderId,
    text: turn.text.slice(0, 2000),
    at: turn.at,
    ...(() => {
      const original = store.get<{ id: string; event: IncomingEvent }>(
        'inbox',
        turn.sourceEventId,
      )?.event;
      if (
        !original ||
        original.platform !== room.platform ||
        original.accountId !== room.accountId ||
        original.roomId !== (room.externalRoomId ?? room.id) ||
        (original.threadId ?? '') !== (room.threadId ?? '')
      )
        return {};
      return { replyAuthorId: original.replyAuthorId, mentionTargets: original.mentionTargets };
    })(),
  }));
  let budget = 6000;
  const bounded = history
    .reverse()
    .filter((turn) => {
      if (turn.text.length > budget) return false;
      budget -= turn.text.length;
      return true;
    })
    .reverse();
  return {
    speakerId: actor,
    reply: {
      messageId: event.replyTo,
      authorId: event.replyAuthorId,
      toBot: event.replyToBot || event.replyAuthorId === event.accountId,
      toOther: event.otherTarget,
    },
    history: bounded,
    recentSpeakers: [
      ...new Set(bounded.filter((turn) => turn.role === 'user').map((turn) => turn.speakerId)),
    ].slice(-10),
    elapsedSinceHumanMs: humans.at(-1) ? now - humans.at(-1)!.at : null,
    elapsedSinceBotMs: bots.at(-1) ? now - bots.at(-1)!.at : null,
    humanMessagesPerMinute: humans.filter((turn) => turn.at >= now - 60000).length,
    currentTerms: scopedTerms(event.text),
    topicTerms: scopedTerms(
      humans
        .slice(-3)
        .map((turn) => turn.text)
        .join(' '),
    ),
    topic: topicSignal(
      event.text,
      scopedTerms(
        humans
          .slice(-3)
          .map((turn) => turn.text)
          .join(' '),
      ),
      turns.at(-1)?.role === 'assistant' && /[?？]\s*$/u.test(turns.at(-1)?.text ?? ''),
      [character.name, character.id, ...character.aliases],
    ),
    scope: {
      roomId: room.id,
      segment: room.segment,
      characterId: room.characterId,
      revision: room.revision,
      policyVersion: room.policyVersion,
      permissionVersion:
        store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ?? 0,
      cap,
    },
  };
}
export interface AutonomyInput {
  style?: Style;
  event: IncomingEvent;
  room: Room;
  character: Character;
  now: number;
  context: ParticipationContext;
}
/** Optional local evaluator. Absent or failed evaluators leave autonomous participation off. */
export interface AutonomyPort {
  evaluate(input: AutonomyInput): Decision | undefined | Promise<Decision | undefined>;
}
