import type { Repository } from './ports.js';
import type { Turn } from './engine.js';
import type { Memory } from './memory.js';
import { canRead, type ReadContext } from './scopes.js';
import { Timezones } from './timezones.js';
export function timeReference(
  store: Repository,
  context: ReadContext,
  utteredAt: number,
  history: Turn[],
  memories: Memory[],
) {
  const elapsed = (at: number | null) =>
    at !== null && Number.isFinite(at) && at <= context.now ? context.now - at : null;
  const prior = history.filter(
    (t) =>
      t.roomId === context.room.id &&
      t.segment === context.room.segment &&
      !t.deleted &&
      t.status === 'sent' &&
      t.expiresAt > context.now &&
      t.role === 'user' &&
      (t.actorId ?? t.senderId) === context.actorId &&
      t.at < utteredAt,
  );
  const last = prior.length ? Math.max(...prior.map((t) => t.at)) : null;
  return (
    'Verified time reference (recording time is not event time; unknown elapsed times stay unknown): ' +
    JSON.stringify({
      nowUtc: new Date(context.now).toISOString(),
      utteredAtUtc: new Date(utteredAt).toISOString(),
      timezone: new Timezones(store).forActor(context.actorId).timezone,
      lastConversation: { roomId: context.room.id, at: last, elapsedMs: elapsed(last) },
      events: memories
        .filter((m) => canRead(store, m, context))
        .map((m) => ({
          memoryId: m.id,
          sourceIds: m.sourceIds,
          recordedAt: m.createdAt,
          eventAt: m.eventAt ?? null,
          elapsedMs: elapsed(m.eventAt ?? null),
        })),
    })
  );
}
