import { utteranceIntent } from './utterance-intent.js';
import {
  emotionSchema,
  emotionDeltas,
  sensitiveDeltas,
  decayEmotions,
  type EmotionVector,
} from './emotions.js';
import type { Repository, Room } from './ports.js';
import type { Character } from './characters.js';
export interface InteractionState {
  id: string;
  emotions?: EmotionVector;
  roomId?: string;
  characterId?: string;
  segment?: string;
  calm: number;
  energy: number;
  focus: number;
  updatedAt: number;
  lastInteractionAt?: number;
  lastProactiveAt?: number;
  address?: string;
}
export const stateKey = (room: Room) => JSON.stringify([room.id, room.characterId, room.segment]);
export function decay(
  state: InteractionState,
  now: number,
  baseline: { calm: number; energy: number; focus: number },
) {
  if (!Number.isFinite(now) || !Number.isFinite(state.updatedAt))
    throw Error('Invalid state clock');
  const factor = 2 ** (-Math.max(0, now - state.updatedAt) / 3600000);
  return {
    ...state,
    calm: baseline.calm + (state.calm - baseline.calm) * factor,
    energy: baseline.energy + (state.energy - baseline.energy) * factor,
    focus: baseline.focus + (state.focus - baseline.focus) * factor,
    updatedAt: Math.max(now, state.updatedAt),
  };
}
export class StateService {
  constructor(private store: Repository) {}
  read(room: Room, character: Character, now: number) {
    const baseline = { calm: 50, energy: character.traits.energy, focus: 50 };
    const existing = this.store.get<InteractionState>('interaction_states', stateKey(room));
    return {
      ...decay(
        this.store.get<InteractionState>('interaction_states', stateKey(room)) ?? {
          id: stateKey(room),
          ...baseline,
          updatedAt: now,
        },
        now,
        baseline,
      ),
      roomId: room.id,
      characterId: room.characterId,
      segment: room.segment,
      emotions: decayEmotions(
        emotionSchema.parse(existing?.emotions ?? {}),
        existing?.updatedAt ?? now,
        now,
      ),
    };
  }
  reset(room: Room) {
    this.store.remove('interaction_states', stateKey(room));
  }
  event(room: Room, character: Character, now: number, text: string, logicalEventId: string) {
    return this.store.transaction(() => {
      const id = 'state-event:' + JSON.stringify([stateKey(room), logicalEventId]);
      if (this.store.get('settings', id)) return this.read(room, character, now);
      const next = this.delivered(room, character, now, text);
      this.store.put('settings', {
        id,
        roomId: room.id,
        characterId: room.characterId,
        segment: room.segment,
        logicalEventId,
        at: now,
      });
      return next;
    });
  }
  delivered(room: Room, character: Character, now: number, text: string) {
    const current = this.read(room, character, now);
    const upbeat = /기쁘|신나|좋아|완성/u.test(text),
      quiet = /차분|쉬|힘들/u.test(text);
    const bound = (n: number) => Math.max(0, Math.min(100, n));
    const emotions = { ...current.emotions };
    for (const [key, change] of Object.entries(
      sensitiveDeltas(
        emotionDeltas(text, utteranceIntent(text)),
        character.traits,
        utteranceIntent(text),
      ),
    ))
      emotions[key as keyof EmotionVector] = bound(emotions[key as keyof EmotionVector] + change);
    const next = {
      ...current,
      emotions: emotionSchema.parse(emotions),
      energy: bound(current.energy + (upbeat ? 8 : quiet ? -6 : 0)),
      calm: bound(current.calm + (quiet ? 8 : upbeat ? -4 : 0)),
      focus: bound(current.focus + 2),
      lastInteractionAt: Math.max(now, current.lastInteractionAt ?? now),
    };
    this.store.put('interaction_states', next);
    return next;
  }
}
