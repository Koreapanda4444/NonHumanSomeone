import { z } from 'zod';
import type { Repository, Room } from './ports.js';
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
  read(room: Room) {
    const record = this.store.get<{ id: string; version: number; mode: unknown }>(
      'settings',
      participationSettingId(room.id),
    );
    // No implicit upgrade: an existing unset room keeps its v0.1 behavior.
    return record
      ? participationSettingSchema.parse({ version: record.version, mode: record.mode })
      : undefined;
  }
  setRoom(room: Room, mode: unknown) {
    const setting = participationSettingSchema.parse({ mode });
    return this.store.transaction(() => {
      const current = this.store.get<Room>('rooms', room.id);
      if (!current) throw Error('Room not found');
      this.store.put('settings', { id: participationSettingId(room.id), ...setting });
      this.store.put('rooms', { ...current, policyVersion: current.policyVersion + 1 });
      return setting;
    });
  }
}
