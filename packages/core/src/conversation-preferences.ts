import type { Style } from './style.js';
import { z } from 'zod';
import type { Repository, Room } from './ports.js';
export const conversationPreferenceSchema = z
  .object({
    address: z.string().max(40).optional(),
    speech: z.enum(['casual', 'polite', 'mixed']).optional(),
    jokes: z.boolean().optional(),
    length: z.enum(['short', 'normal', 'rich']).optional(),
  })
  .strict();
export type ConversationPreference = z.infer<typeof conversationPreferenceSchema>;
export type PreferenceScope = 'room' | 'private';
interface PreferenceRecord {
  id: string;
  actorId: string;
  characterId: string;
  roomId?: string;
  value: ConversationPreference;
  revision: number;
}
export class ConversationPreferences {
  constructor(readonly store: Repository) {}
  private key(actorId: string, room: Room, scope: PreferenceScope) {
    return (
      'conversation-preference:' +
      JSON.stringify([actorId, room.characterId, scope === 'private' ? 'private' : room.id])
    );
  }
  read(actorId: string, room: Room, scope: PreferenceScope = 'room') {
    return (
      this.store.get<PreferenceRecord>('settings', this.key(actorId, room, scope))?.value ?? {}
    );
  }
  set(actorId: string, room: Room, value: unknown, scope: PreferenceScope = 'room') {
    const parsed = conversationPreferenceSchema.parse(value),
      id = this.key(actorId, room, scope),
      old = this.store.get<PreferenceRecord>('settings', id);
    this.store.put<PreferenceRecord>('settings', {
      id,
      actorId,
      characterId: room.characterId,
      ...(scope === 'room' ? { roomId: room.id } : {}),
      value: parsed,
      revision: (old?.revision ?? 0) + 1,
    });
    return parsed;
  }
  clear(actorId: string, room: Room, scope: PreferenceScope = 'room') {
    this.store.remove('settings', this.key(actorId, room, scope));
  }
  resolve(actorId: string, room: Room, base: Style, current: ConversationPreference = {}) {
    const stored = {
      ...(room.kind === 'personal' ? this.read(actorId, room, 'private') : {}),
      ...this.read(actorId, room),
      ...conversationPreferenceSchema.parse(current),
    };
    const { jokes, ...style } = stored;
    return {
      style: { ...base, ...style },
      jokes: jokes ?? true,
      explicitLength: stored.length !== undefined,
    };
  }
  snapshot(actorId: string, room: Room) {
    return { room: this.read(actorId, room), private: this.read(actorId, room, 'private') };
  }
}
