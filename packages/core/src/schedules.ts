import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import { timezoneSchema } from './timezones.js';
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
  revision?: number;
  topic?: string;
  topicSourceId?: string;
  followupConsent?: {
    topic: string;
    roomId: string;
    characterId: string;
    segment: string;
    confirmedAt: number;
  };
  requestId?: string;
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
    timezoneSchema.parse(input.timezone);
    quiet(now, input.timezone, input.quietStart, input.quietEnd);
    if (input.requestId) {
      z.string().min(8).max(100).parse(input.requestId);
      const prior = this.store
        .list<Schedule>('schedules')
        .find((s) => s.ownerId === actorId && s.requestId === input.requestId);
      if (prior) {
        if (
          ['roomId', 'dueAt', 'timezone', 'text', 'kind'].some(
            (k) => prior[k as keyof Schedule] !== input[k as keyof typeof input],
          )
        )
          throw Error('Request ID already used for different schedule');
        return prior;
      }
    }
    if (input.kind === 'followup' && input.topicSourceId) {
      const source = this.store.get<{
        id: string;
        roomId: string;
        segment: string;
        role: string;
        actorId?: string;
        senderId: string;
        deleted?: boolean;
        expiresAt: number;
        status: string;
      }>('turns', input.topicSourceId);
      if (
        !source ||
        source.roomId !== room.id ||
        source.segment !== room.segment ||
        source.role !== 'user' ||
        (source.actorId ?? source.senderId) !== actorId ||
        source.deleted ||
        source.expiresAt <= now ||
        source.status !== 'sent'
      )
        throw Error('Unavailable topic source');
    }
    const topic =
      input.kind === 'followup'
        ? z
            .string()
            .trim()
            .min(1)
            .max(200)
            .parse(input.topic ?? input.text)
        : undefined;
    const schedule: Schedule = {
      ...input,
      id: randomUUID(),
      ownerId: actorId,
      revision: 1,
      topic,
      followupConsent: topic
        ? {
            topic,
            roomId: room.id,
            characterId: room.characterId,
            segment: room.segment,
            confirmedAt: now,
          }
        : undefined,
      status: 'queued',
    };
    this.store.put('schedules', schedule);
    return schedule;
  }
  update(
    actorId: string,
    id: string,
    input: Omit<Schedule, 'id' | 'ownerId' | 'status'>,
    now: number,
  ) {
    return this.store.transaction(() => {
      const old = this.store.get<Schedule>('schedules', id);
      if (!old || old.ownerId !== actorId || old.status !== 'queued')
        throw Error('Only own queued schedule can be edited');
      const validated = this.create(actorId, { ...input, requestId: undefined }, now);
      this.store.remove('schedules', validated.id);
      const next = {
        ...validated,
        id,
        requestId: old.requestId,
        revision: (old.revision ?? 1) + 1,
      };
      this.store.put('schedules', next);
      return next;
    });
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
      !['queued', 'sending'].includes(current.status) ||
      (current.revision ?? 1) !== (s.revision ?? 1) ||
      !room ||
      !isMember(this.store, s.roomId, s.ownerId)
    )
      return false;
    if (s.kind === 'followup') {
      const consent = current.followupConsent;
      if (
        !consent ||
        consent.roomId !== room.id ||
        consent.characterId !== room.characterId ||
        consent.segment !== room.segment ||
        consent.topic !== current.topic
      )
        return false;
      if (s.topicSourceId) {
        const source = this.store.get<{ id: string; deleted?: boolean; expiresAt: number }>(
          'turns',
          s.topicSourceId,
        );
        if (!source || source.deleted || source.expiresAt <= now) return false;
      }
    }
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
