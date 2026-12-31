import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import { ConversationSessions } from './conversation-sessions.js';
export const followupWindowSchema = z.number().int().min(1000).max(600000);
export const participationModeSchema = z.enum(['OFF', 'MENTION', 'CONVERSATION', 'AUTO', 'ALWAYS']);
export type ParticipationMode = z.infer<typeof participationModeSchema>;
export const participationSettingSchema = z
  .object({
    version: z.literal(1).default(1),
    mode: participationModeSchema,
  })
  .strict();
export const participationSettingId = (roomId: string) => 'participation-mode:' + roomId;
export class ParticipationModes {
  constructor(readonly store: Repository) {}
  initializeNewRoom(room: Room, mode: ParticipationMode) {
    const id = 'participation-default:' + room.id;
    if (!this.store.get('settings', id))
      this.store.put('settings', { id, ...participationSettingSchema.parse({ mode }) });
  }
  read(room: Room) {
    return this.stored(room.id);
  }
  private stored(roomId: string) {
    const record = this.store.get<{ id: string; version: number; mode: unknown }>(
      'settings',
      participationSettingId(roomId),
    );
    // No implicit upgrade: an existing unset room keeps its v0.1 behavior.
    return record
      ? participationSettingSchema.parse({ version: record.version, mode: record.mode })
      : undefined;
  }
  private bump(predicate: (room: Room) => boolean) {
    for (const room of this.store.list<Room>('rooms').filter(predicate)) {
      this.store.put('rooms', { ...room, policyVersion: room.policyVersion + 1 });
      new ConversationSessions(this.store).clearRoom(room.id);
    }
  }
  window(room: Room): { windowMs: number; source: string } {
    const own = this.store.get<{ id: string; followupWindowMs: number }>(
      'settings',
      'participation-timing:' + room.id,
    );
    const parentId = room.threadId
      ? JSON.stringify([room.platform, room.accountId, room.externalRoomId, ''])
      : undefined;
    const parent = parentId
      ? this.store.get<{ id: string; followupWindowMs: number }>(
          'settings',
          'participation-timing:' + parentId,
        )
      : undefined;
    const guild = room.guildId
      ? this.store.get<{ id: string; followupWindowMs?: number }>(
          'settings',
          'discord-guild:' + room.guildId,
        )
      : undefined;
    const value = own ?? parent ?? (guild?.followupWindowMs === undefined ? undefined : guild);
    return {
      windowMs: value ? followupWindowSchema.parse(value.followupWindowMs) : 90000,
      source: own ? 'room' : parent ? 'parent' : value ? 'guild' : 'default',
    };
  }
  setWindow(room: Room, milliseconds?: number) {
    const value = milliseconds === undefined ? undefined : followupWindowSchema.parse(milliseconds);
    return this.store.transaction(() => {
      if (!this.store.get('rooms', room.id)) throw Error('Room not found');
      const id = 'participation-timing:' + room.id;
      if (value === undefined) this.store.remove('settings', id);
      else this.store.put('settings', { id, followupWindowMs: value });
      this.bump(
        (candidate) =>
          candidate.id === room.id ||
          (!room.threadId &&
            room.externalRoomId !== undefined &&
            Boolean(candidate.threadId) &&
            candidate.platform === room.platform &&
            candidate.accountId === room.accountId &&
            candidate.externalRoomId === room.externalRoomId),
      );
      return this.window(room);
    });
  }
  setRoom(room: Room, mode: unknown) {
    const setting = participationSettingSchema.parse({ mode });
    return this.store.transaction(() => {
      const current = this.store.get<Room>('rooms', room.id);
      if (!current) throw Error('Room not found');
      this.store.put('settings', { id: participationSettingId(room.id), ...setting });
      this.bump(
        (candidate) =>
          candidate.id === room.id ||
          (!room.threadId &&
            room.externalRoomId !== undefined &&
            Boolean(candidate.threadId) &&
            candidate.platform === room.platform &&
            candidate.accountId === room.accountId &&
            candidate.externalRoomId === room.externalRoomId),
      );
      return setting;
    });
  }
  resetRoom(room: Room) {
    return this.store.transaction(() => {
      this.store.remove('settings', participationSettingId(room.id));
      this.bump(
        (candidate) =>
          candidate.id === room.id ||
          (!room.threadId &&
            room.externalRoomId !== undefined &&
            Boolean(candidate.threadId) &&
            candidate.platform === room.platform &&
            candidate.accountId === room.accountId &&
            candidate.externalRoomId === room.externalRoomId),
      );
      return this.resolve(room);
    });
  }
  setGuild(guildId: string, mode: unknown) {
    z.string().min(1).max(200).parse(guildId);
    const parsed = mode === undefined ? undefined : participationModeSchema.parse(mode);
    return this.store.transaction(() => {
      const id = 'discord-guild:' + guildId;
      this.store.put('settings', {
        ...this.store.get<{ id: string }>('settings', id),
        id,
        mode: parsed,
      });
      this.bump((room) => room.guildId === guildId);
    });
  }
  resolve(room: Room): { mode: ParticipationMode | 'LEGACY'; source: string } {
    if (
      this.store.get<{ id: string; enabled: boolean }>('settings', 'platform:' + room.platform)
        ?.enabled === false
    )
      return { mode: 'OFF', source: 'platform_stop' };
    const guild = room.guildId
      ? this.store.get<{ id: string; disabled?: boolean; mode?: unknown }>(
          'settings',
          'discord-guild:' + room.guildId,
        )
      : undefined;
    if (guild?.disabled) return { mode: 'OFF', source: 'guild_stop' };
    const parentId = room.threadId
      ? JSON.stringify([room.platform, room.accountId, room.externalRoomId, ''])
      : undefined;
    const guildMode =
      guild?.mode === undefined ? undefined : participationModeSchema.parse(guild.mode);
    const parent = parentId ? this.stored(parentId) : undefined;
    const current = this.read(room);
    if (guildMode === 'OFF') return { mode: 'OFF', source: 'guild' };
    if (parent?.mode === 'OFF') return { mode: 'OFF', source: 'parent' };
    if (
      [room.id, ...(parentId ? [parentId] : [])].some(
        (id) =>
          this.store.get<{ id: string; enabled?: boolean }>('settings', 'room-behavior:' + id)
            ?.enabled === false,
      )
    )
      return { mode: 'OFF', source: 'room_stop' };
    const initial = this.store.get<{ id: string; mode: ParticipationMode }>(
      'settings',
      'participation-default:' + room.id,
    );
    return current
      ? { mode: current.mode, source: 'room' }
      : parent
        ? { mode: parent.mode, source: 'parent' }
        : guildMode
          ? { mode: guildMode, source: 'guild' }
          : initial
            ? { mode: participationModeSchema.parse(initial.mode), source: 'new_room_default' }
            : { mode: 'LEGACY', source: 'legacy' };
  }
}
