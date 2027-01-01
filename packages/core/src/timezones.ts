import { z } from 'zod';
import type { Repository } from './ports.js';
export const timezoneSchema = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Use a valid IANA timezone')
  .transform(
    (value) => new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone,
  );
export class Timezones {
  constructor(readonly store: Repository) {}
  server() {
    return timezoneSchema.parse(
      this.store.get<{ id: string; value: string }>('settings', 'server-timezone')?.value ?? 'UTC',
    );
  }
  forActor(actorId: string) {
    const own = this.store.get<{ id: string; value: string }>(
      'settings',
      'user-timezone:' + actorId,
    )?.value;
    return {
      timezone: own ? timezoneSchema.parse(own) : this.server(),
      override: own ?? null,
      source: own ? 'user' : 'server',
    };
  }
  setActor(actorId: string, value: string | null) {
    if (value === null) this.store.remove('settings', 'user-timezone:' + actorId);
    else
      this.store.put('settings', {
        id: 'user-timezone:' + actorId,
        value: timezoneSchema.parse(value),
      });
    return this.forActor(actorId);
  }
  setServer(value: string) {
    const timezone = timezoneSchema.parse(value);
    this.store.put('settings', { id: 'server-timezone', value: timezone });
    return timezone;
  }
}
export function localParts(at: number, timezone: string) {
  z.number().finite().parse(at);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezoneSchema.parse(timezone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  return Object.fromEntries(
    parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]),
  );
}
