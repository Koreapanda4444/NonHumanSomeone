import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import { eventKey, type IncomingEvent } from './types.js';
import type { InboxRecord } from './inbox.js';
import { actorFor } from './scopes.js';
export const autonomyLimitsSchema = z
  .object({
    minIntervalMs: z.number().int().min(0).max(3600000).default(600000),
    roomHourly: z.number().int().min(1).max(1000).default(6),
    guildHourly: z.number().int().min(1).max(10000).default(30),
    maxConsecutive: z.number().int().min(1).max(5).default(1),
  })
  .strict();
type Limits = z.infer<typeof autonomyLimitsSchema>;
interface Reservation {
  id: string;
  sourceEventId: string;
  roomId: string;
  guildKey: string;
  actorId: string;
  streak: number;
  at: number;
  humanSequence: number;
  kind: 'text' | 'reaction';
  status: 'reserved' | 'sent' | 'unknown' | 'released';
}
const prefix = 'autonomy-reservation:';
export class AutonomyQuota {
  constructor(readonly store: Repository) {}
  private guildKey(room: Room) {
    return JSON.stringify([room.platform, room.accountId, room.guildId ?? 'private']);
  }
  limits(room: Room): Limits {
    const guild = autonomyLimitsSchema.parse(
      this.store.get<{ id: string; limits: Partial<Limits> }>(
        'settings',
        'autonomy-limits:guild:' + this.guildKey(room),
      )?.limits ?? {},
    );
    const local = this.store.get<{ id: string; limits: Partial<Limits> }>(
      'settings',
      'autonomy-limits:room:' + room.id,
    )?.limits;
    return local
      ? {
          minIntervalMs: Math.max(guild.minIntervalMs, local.minIntervalMs ?? 0),
          roomHourly: Math.min(guild.roomHourly, local.roomHourly ?? guild.roomHourly),
          guildHourly: guild.guildHourly,
          maxConsecutive: Math.min(
            guild.maxConsecutive,
            local.maxConsecutive ?? guild.maxConsecutive,
          ),
        }
      : guild;
  }
  set(room: Room, scope: 'room' | 'guild', patch: unknown) {
    const change = autonomyLimitsSchema.partial().parse(patch);
    const id =
      scope === 'guild'
        ? 'autonomy-limits:guild:' + this.guildKey(room)
        : 'autonomy-limits:room:' + room.id;
    const previous =
      this.store.get<{ id: string; limits: Partial<Limits> }>('settings', id)?.limits ?? {};
    this.store.put('settings', { id, limits: { ...previous, ...change } });
    return this.limits(room);
  }
  recover() {
    for (const row of this.store.list<Reservation>('settings'))
      if (row.id.startsWith(prefix) && row.status === 'reserved')
        this.store.put('settings', { ...row, status: 'unknown' });
  }
  reserve(event: IncomingEvent, room: Room, now: number, kind: 'text' | 'reaction', commit = true) {
    return this.store.transaction(() => {
      const sourceEventId = eventKey(event),
        id = prefix + sourceEventId;
      const source = this.store.get<InboxRecord>('inbox', sourceEventId);
      if (
        !source ||
        source.event.bot ||
        !['message', 'audio'].includes(source.event.kind) ||
        (event.platform !== 'web' && event.senderId === event.accountId)
      )
        return { allowed: false as const, reasonCode: 'autonomy_requires_human_input' };
      if (this.store.get('settings', id))
        return { allowed: false as const, reasonCode: 'autonomy_duplicate_source' };
      const records = this.store
        .list<Reservation>('settings')
        .filter((row) => row.id.startsWith(prefix));
      for (const row of records) if (row.at < now - 7200000) this.store.remove('settings', row.id);
      const active = records.filter((row) => row.status !== 'released' && now - row.at < 3600000);
      const own = active.filter((row) => row.roomId === room.id),
        limits = this.limits(room),
        guildKey = this.guildKey(room);
      if (own.length >= limits.roomHourly)
        return { allowed: false as const, reasonCode: 'autonomy_room_hourly_limit' };
      if (active.filter((row) => row.guildKey === guildKey).length >= limits.guildHourly)
        return { allowed: false as const, reasonCode: 'autonomy_guild_hourly_limit' };
      const last = own.sort((a, b) => b.at - a.at || b.humanSequence - a.humanSequence)[0];
      if (last && source.sequence <= last.humanSequence)
        return { allowed: false as const, reasonCode: 'autonomy_consecutive_limit' };
      const lastText = own.filter((row) => row.kind === 'text')[0];
      const actorId = actorFor(this.store, event);
      const intervened =
        lastText &&
        this.store
          .list<{
            id: string;
            roomId: string;
            role: string;
            status: string;
            sequence: number;
            participationKind?: string;
            actorId?: string;
            senderId: string;
          }>('turns')
          .some(
            (turn) =>
              turn.roomId === room.id &&
              turn.role === 'user' &&
              turn.status === 'sent' &&
              turn.sequence > lastText.humanSequence * 2 &&
              (turn.participationKind === 'direct' || (turn.actorId ?? turn.senderId) !== actorId),
          );
      const streak =
        lastText && lastText.actorId === actorId && !intervened ? (lastText.streak ?? 1) + 1 : 1;
      if (kind === 'text' && streak > limits.maxConsecutive)
        return { allowed: false as const, reasonCode: 'autonomy_consecutive_limit' };
      if (kind === 'text' && lastText && now - lastText.at < limits.minIntervalMs)
        return { allowed: false as const, reasonCode: 'autonomy_min_interval' };
      if (commit)
        this.store.put<Reservation>('settings', {
          id,
          sourceEventId,
          roomId: room.id,
          guildKey,
          actorId,
          streak,
          at: now,
          humanSequence: source.sequence,
          kind,
          status: 'reserved',
        });
      return { allowed: true as const, id };
    });
  }
  settle(id: string, status: 'sent' | 'unknown' | 'released') {
    const row = this.store.get<Reservation>('settings', id);
    if (row) this.store.put('settings', { ...row, status });
  }
}
