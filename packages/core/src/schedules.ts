import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import { localParts, Timezones, timezoneSchema } from './timezones.js';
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
  reservedAt?: number;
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
export const schedulePolicySchema = z
  .object({
    stopped: z.boolean().default(false),
    reminderDaily: z.number().int().min(0).max(100).default(20),
    followupDaily: z.number().int().min(0).max(10).default(1),
    quietStart: hhmm.default('22:00'),
    quietEnd: hhmm.default('08:00'),
    quietReminders: z.boolean().default(false),
  })
  .strict();
export class Schedules {
  constructor(
    readonly store: Repository,
    readonly startedAt: number,
    readonly clock?: () => number,
  ) {
    for (const s of store.list<Schedule>('schedules'))
      if (s.status === 'sending') store.put('schedules', { ...s, status: 'unknown' });
  }
  policy(actorId: string) {
    return schedulePolicySchema.parse(
      this.store.get<{ id: string; value: unknown }>('settings', 'schedule-policy:' + actorId)
        ?.value ?? {},
    );
  }
  setPolicy(actorId: string, value: unknown) {
    const policy = schedulePolicySchema.parse(value);
    this.store.transaction(() => {
      this.store.put('settings', { id: 'schedule-policy:' + actorId, value: policy });
      if (policy.stopped)
        for (const s of this.store.list<Schedule>('schedules'))
          if (s.ownerId === actorId && ['queued', 'sending'].includes(s.status))
            this.cancel(actorId, s.id);
    });
    return policy;
  }
  private quotaAllowed(s: Schedule, now: number) {
    const policy = this.policy(s.ownerId),
      zone = new Timezones(this.store).forActor(s.ownerId).timezone;
    const day = (at: number) => {
      const p = localParts(at, zone);
      return p.year + '-' + p.month + '-' + p.day;
    };
    const used = this.store
      .list<Schedule>('schedules')
      .filter(
        (x) =>
          x.id !== s.id &&
          x.ownerId === s.ownerId &&
          x.kind === s.kind &&
          x.reservedAt !== undefined &&
          day(x.reservedAt) === day(now),
      ).length;
    return (
      !policy.stopped &&
      used < (s.kind === 'followup' ? policy.followupDaily : policy.reminderDaily) &&
      (!(
        this.store.get('settings', 'schedule-policy:' + s.ownerId) &&
        (s.kind === 'followup' || policy.quietReminders)
      ) ||
        !quiet(now, zone, policy.quietStart, policy.quietEnd))
    );
  }
  create(actorId: string, input: Omit<Schedule, 'id' | 'ownerId' | 'status'>, now: number) {
    const room = this.store.get<Room>('rooms', input.roomId);
    if (!room || room.kind === 'temporary' || !isMember(this.store, room.id, actorId))
      throw Error('Forbidden schedule');
    if (this.policy(actorId).stopped) throw Error('Schedules are stopped');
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
      room.archived ||
      !this.quotaAllowed(s, now) ||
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
        if (c.status !== 'queued' || !this.allowed(c, now)) return false;
        this.store.put('schedules', { ...s, status: 'sending', reservedAt: now });
        return true;
      });
      if (!claimed) continue;
      try {
        if (!this.allowed(s, now)) {
          this.store.put('schedules', { ...s, status: 'cancelled', consent: false });
          continue;
        }
        await send(s, () => this.allowed(s, this.clock?.() ?? now));
        const current = this.store.get<Schedule>('schedules', s.id)!;
        if (current.status !== 'cancelled')
          this.store.put('schedules', { ...current, status: 'sent', sentAt: now });
      } catch {
        const current = this.store.get<Schedule>('schedules', s.id)!;
        if (current.status !== 'cancelled')
          this.store.put('schedules', { ...current, status: 'unknown' });
      }
    }
  }
}
