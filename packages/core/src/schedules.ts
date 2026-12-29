import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import { isMember } from './scopes.js';
export interface Schedule {
  id: string;
  ownerId: string;
  roomId: string;
  dueAt: number;
  timezone: string;
  text: string;
  kind: 'reminder' | 'followup';
  consent: boolean;
  quietStart: string;
  quietEnd: string;
  status: 'queued' | 'sending' | 'sent' | 'cancelled' | 'missed' | 'unknown';
  sentAt?: number;
}
const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export function quiet(now: number, timezone: string, start = '22:00', end = '08:00') {
  hhmm.parse(start);
  hhmm.parse(end);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const value =
    parts.find((x) => x.type === 'hour')!.value +
    ':' +
    parts.find((x) => x.type === 'minute')!.value;
  return start === end
    ? false
    : start < end
      ? value >= start && value < end
      : value >= start || value < end;
}
export class Schedules {
  constructor(
    readonly store: Repository,
    readonly startedAt: number,
  ) {
    for (const s of store.list<Schedule>('schedules'))
      if (s.status === 'sending') store.put('schedules', { ...s, status: 'unknown' });
  }
  create(actorId: string, input: Omit<Schedule, 'id' | 'ownerId' | 'status'>, now: number) {
    const room = this.store.get<Room>('rooms', input.roomId);
    if (!room || room.kind === 'temporary' || !isMember(this.store, room.id, actorId))
      throw Error('Forbidden schedule');
    if (
      !Number.isFinite(input.dueAt) ||
      input.dueAt <= now ||
      !input.consent ||
      !input.text.trim() ||
      input.text.length > 2000
    )
      throw Error('Explicit future time text and consent required');
    quiet(now, input.timezone, input.quietStart, input.quietEnd);
    const schedule: Schedule = { ...input, id: randomUUID(), ownerId: actorId, status: 'queued' };
    this.store.put('schedules', schedule);
    return schedule;
  }
  cancel(actorId: string, id: string) {
    const s = this.store.get<Schedule>('schedules', id);
    if (!s || s.ownerId !== actorId) throw Error('Forbidden schedule');
    this.store.put('schedules', { ...s, status: 'cancelled', consent: false });
  }
  allowed(s: Schedule, now: number) {
    const current = this.store.get<Schedule>('schedules', s.id);
    const room = this.store.get<Room>('rooms', s.roomId);
    if (
      !current?.consent ||
      current.status === 'cancelled' ||
      !room ||
      !isMember(this.store, s.roomId, s.ownerId)
    )
      return false;
    const enabled =
      this.store.get<{ id: string; enabled: boolean }>('settings', 'platform:' + room.platform)
        ?.enabled !== false;
    const behavior = this.store.get<{ id: string; enabled?: boolean }>(
      'settings',
      'room-behavior:' + room.id,
    );
    return (
      enabled && behavior?.enabled !== false && !quiet(now, s.timezone, s.quietStart, s.quietEnd)
    );
  }
  async tick(now: number, send: (s: Schedule, allowed: () => boolean) => Promise<void>) {
    for (const s of this.store
      .list<Schedule>('schedules')
      .filter((s) => s.status === 'queued' && s.dueAt <= now)) {
      const last = this.store
        .list<Schedule>('schedules')
        .filter((x) => x.ownerId === s.ownerId && x.kind === 'followup' && x.sentAt !== undefined)
        .sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0))[0];
      const room = this.store.get<Room>('rooms', s.roomId);
      const newInteraction =
        !last ||
        this.store
          .list<{ id: string; roomId: string; role: string; senderId: string; at: number }>('turns')
          .some(
            (t) =>
              t.roomId === s.roomId &&
              t.role === 'user' &&
              t.at > last.sentAt! &&
              (t.senderId === s.ownerId ||
                (room?.ownerId === s.ownerId && room?.externalUserId === t.senderId)),
          );
      if (
        (s.kind === 'followup' && !newInteraction) ||
        s.dueAt < this.startedAt ||
        !this.allowed(s, now) ||
        (s.kind === 'followup' && last && now - last.sentAt! < 86400000)
      ) {
        this.store.put('schedules', { ...s, status: 'missed' });
        continue;
      }
      const claimed = this.store.transaction(() => {
        const c = this.store.get<Schedule>('schedules', s.id)!;
        if (c.status !== 'queued') return false;
        this.store.put('schedules', { ...s, status: 'sending' });
        return true;
      });
      if (!claimed) continue;
      try {
        if (!this.allowed(s, now)) {
          this.store.put('schedules', { ...s, status: 'cancelled', consent: false });
          continue;
        }
        await send(s, () => this.allowed(s, now));
        const current = this.store.get<Schedule>('schedules', s.id)!;
        if (current.status !== 'cancelled')
          this.store.put('schedules', { ...s, status: 'sent', sentAt: now });
      } catch {
        const current = this.store.get<Schedule>('schedules', s.id)!;
        if (current.status !== 'cancelled')
          this.store.put('schedules', { ...s, status: 'unknown' });
      }
    }
  }
}
