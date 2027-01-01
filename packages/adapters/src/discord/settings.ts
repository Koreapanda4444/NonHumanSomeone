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
const roomChannel = (room: Room) =>
  room.externalRoomId?.slice((room.guildId?.length ?? 0) + 1).replace(/^voice:/, '');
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
  bindRoom(room: Room, characterId: string, revision?: number) {
    const channel = room.threadId ?? roomChannel(room);
    if (room.platform !== 'discord' || !room.guildId || !channel)
      throw Error('Discord guild room required');
    const catalog = new CharacterCatalog(this.store);
    catalog.revision(characterId, revision ?? catalog.get(characterId).revision);
    return this.store.transaction(() => {
      this.setChannel(room.guildId!, channel, characterId);
      return catalog.bind(room.id, characterId, revision);
    });
  }
  setChannel(guildId: string, channelId: string, characterId?: string) {
    if (!guildId || !channelId) throw Error('Guild and channel required');
    if (characterId && !new CharacterCatalog(this.store).get(characterId).active)
      throw Error('Inactive character');
    return this.store.transaction(() => {
      const id = 'discord-character:' + JSON.stringify([guildId, channelId]);
      if (characterId) this.store.put('settings', { id, characterId });
      else this.store.remove('settings', id);
      for (let room of this.store.list<Room>('rooms'))
        if (room.guildId === guildId) {
          const parent = roomChannel(room),
            explicitChild =
              room.threadId &&
              room.threadId !== channelId &&
              this.store.get(
                'settings',
                'discord-character:' + JSON.stringify([guildId, room.threadId]),
              );
          if (
            !characterId &&
            !explicitChild &&
            (room.threadId === channelId || parent === channelId)
          ) {
            const selected = this.assignment(room),
              target = selected.source === 'room' ? 'heesu' : selected.characterId;
            if (room.characterId !== target)
              room = new CharacterCatalog(this.store).bind(room.id, target);
          }
          this.apply(room);
        }
      permissionChange(this.store);
    });
  }
  assignment(room: Room) {
    const parent = roomChannel(room);
    for (const channel of [room.threadId, parent]) {
      if (!channel) continue;
      const value = this.store.get<{ id: string; characterId: string }>(
        'settings',
        'discord-character:' + JSON.stringify([room.guildId, channel]),
      );
      if (value)
        return {
          characterId: value.characterId,
          source: room.threadId === channel ? 'thread' : 'channel',
        };
    }
    return {
      characterId: this.get(room.guildId!).characterId ?? room.characterId,
      source: this.get(room.guildId!).characterId ? 'guild' : 'room',
    };
  }
  apply(room: Room) {
    if (!room.guildId) return room;
    const settings = this.assignment(room);
    if (room.characterId !== settings.characterId)
      return new CharacterCatalog(this.store).bind(room.id, settings.characterId);
    return room;
  }
}
