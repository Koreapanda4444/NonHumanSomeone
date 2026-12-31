import type { Repository, Room } from './ports.js';
import type { Character } from './characters.js';
import type { IncomingEvent } from './types.js';
import { actorFor } from './scopes.js';
import { terms } from './search.js';
interface Session {
  id: string;
  roomId: string;
  characterId: string;
  segment: string;
  policyVersion: number;
  actorId: string;
  lastHumanAt: number;
  topic: string[];
  expectsAnswer: boolean;
}
const key = (room: Room) =>
  'conversation:' + JSON.stringify([room.id, room.characterId, room.segment]);
const shifted = (text: string) =>
  /(?:다른\s*(?:얘기|이야기|주제)|새로운\s*(?:화제|주제)|그건\s*그렇고|화제\s*전환)/u.test(text);
const noise = (text: string) => /^(?:ㅋ+|ㅎ+|[.!?\s]+)$/u.test(text.trim());
/** Bounded, room-local continuation metadata; no clock-only blanket response window. */
export class ConversationSessions {
  constructor(readonly store: Repository) {}
  allows(event: IncomingEvent, room: Room, character: Character, now: number, windowMs = 90000) {
    const state = this.store.get<Session>('interaction_states', key(room));
    if (!state) return false;
    const actor = actorFor(this.store, event);
    if (
      state.policyVersion !== room.policyVersion ||
      now < state.lastHumanAt ||
      now - state.lastHumanAt >= windowMs ||
      shifted(event.text)
    ) {
      this.store.remove('interaction_states', state.id);
      return false;
    }
    if (event.otherTarget || event.bot || actor !== state.actorId || noise(event.text))
      return false;
    const excluded = new Set([...terms(character.name), ...terms(character.id)]);
    const query = [...terms(event.text)].filter((term) => !excluded.has(term));
    const overlap = query.some((term) => state.topic.includes(term));
    const reference = /^(?:그건|그거|그럼|그러면|그래서|이건|아까 말한).+/u.test(event.text.trim());
    const answer =
      state.expectsAnswer &&
      event.text.trim().length <= 40 &&
      !/[?？]|(?:뭐|어떻게|언제|왜|얼마)/u.test(event.text) &&
      query.length > 0;
    return overlap || reference || answer;
  }
  delivered(event: IncomingEvent, room: Room, character: Character, now: number, reply: string) {
    if (event.regeneratedFrom || event.bot) return;
    const old = this.store.get<Session>('interaction_states', key(room));
    const excluded = new Set([...terms(character.name), ...terms(character.id)]);
    const topic = [...terms(event.text)].filter((term) => !excluded.has(term)).slice(0, 20);
    this.store.put<Session>('interaction_states', {
      id: key(room),
      roomId: room.id,
      characterId: room.characterId,
      segment: room.segment,
      policyVersion: room.policyVersion,
      actorId: actorFor(this.store, event),
      lastHumanAt: Math.min(event.occurredAt, now),
      topic: topic.length ? topic : (old?.topic ?? []),
      expectsAnswer: /[?？]\s*$/u.test(reply),
    });
  }
}
