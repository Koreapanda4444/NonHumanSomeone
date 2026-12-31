import { z } from 'zod';
import type { Repository, Room } from '../../../core/src/ports.js';
import { CharacterCatalog } from '../../../core/src/characters.js';
import { permissionChange } from '../../../core/src/links.js';
import { participationModeSchema } from '../../../core/src/participation-modes.js';
import { followupWindowSchema } from '../../../core/src/participation-modes.js';
import { ConversationSessions } from '../../../core/src/conversation-sessions.js';
const schema = z
  .object({
    disabled: z.boolean().optional(),
    style: z.enum(['short', 'normal', 'rich']).optional(),
    images: z.boolean().optional(),
    characterId: z.string().optional(),
    relation: z.enum(['up', 'same', 'down']).optional(),
    mode: participationModeSchema.optional(),
    followupWindowMs: followupWindowSchema.optional(),
  })
  .strict();
export type GuildSettings = z.infer<typeof schema> & { id: string };
export class DiscordSettings {
  constructor(readonly store: Repository) {}
  get(guildId: string) {
    return (
      this.store.get<GuildSettings>('settings', 'discord-guild:' + guildId) ?? {
        id: 'discord-guild:' + guildId,
      }
    );
  }
  update(guildId: string, patch: unknown) {
    const value = schema.parse(patch);
    if (value.characterId && !new CharacterCatalog(this.store).get(value.characterId).active)
      throw Error('Inactive character');
    return this.store.transaction(() => {
      const next = { ...this.get(guildId), ...value };
      this.store.put('settings', next);
      for (const r of this.store.list<Room>('rooms'))
        if (r.guildId === guildId) {
          this.apply(r);
          const current = this.store.get<Room>('rooms', r.id)!;
          this.store.put('rooms', { ...current, policyVersion: current.policyVersion + 1 });
          new ConversationSessions(this.store).clearRoom(current.id);
        }
      permissionChange(this.store);
      return next;
    });
  }
  apply(room: Room) {
    if (!room.guildId) return room;
    const settings = this.get(room.guildId);
    if (settings.characterId && room.characterId !== settings.characterId)
      return new CharacterCatalog(this.store).bind(room.id, settings.characterId);
    return room;
  }
}
