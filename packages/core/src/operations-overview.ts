import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import type { Turn } from './engine.js';
import type { OutboxRecord } from './outbox.js';
import { usageTotals, type UsageRecord } from './usage.js';
import { Pricebook } from './pricing.js';
import { BudgetService } from './budgets.js';
import { modelTaskSchema } from './models.js';
import { isMember } from './scopes.js';
export const operationsFilterSchema = z
  .object({
    platform: z.enum(['web', 'discord', 'instagram', 'unscoped']).optional(),
    actorId: z.string().min(1).max(1000).optional(),
    characterId: z.string().max(64).optional(),
    provider: z.string().max(100).optional(),
    task: modelTaskSchema.optional(),
    status: z.enum(['reserved', 'success', 'failed', 'cancelled', 'unknown']).optional(),
    fromAt: z.coerce.number().int().nonnegative().optional(),
    untilAt: z.coerce.number().int().nonnegative().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict()
  .refine(
    (x) => x.fromAt === undefined || x.untilAt === undefined || x.fromAt < x.untilAt,
    'Invalid period',
  );
/** Owner operational metadata only. Never project a usage body or an outbox payload. */
export function operationsOverview(
  store: Repository,
  viewerId: string,
  query: unknown,
  now: number,
) {
  const filter = operationsFilterSchema.parse(query),
    rooms = store.list<Room>('rooms'),
    roomMap = new Map(rooms.map((r) => [r.id, r])),
    all = store.list<UsageRecord>('usage'),
    inPeriod = (at: number | undefined) =>
      ((filter.fromAt === undefined && filter.untilAt === undefined) || at !== undefined) &&
      (filter.fromAt === undefined || at! >= filter.fromAt) &&
      (filter.untilAt === undefined || at! < filter.untilAt),
    platform = (row: Partial<UsageRecord>) =>
      row.roomId ? (roomMap.get(row.roomId)?.platform ?? 'unscoped') : 'unscoped';
  const matching = all
    .filter(
      (row) =>
        (!filter.platform || platform(row) === filter.platform) &&
        (!filter.actorId || row.actorId === filter.actorId) &&
        (!filter.characterId || row.characterId === filter.characterId) &&
        (!filter.provider || (row.providerId ?? row.provider) === filter.provider) &&
        (!filter.task || row.task === filter.task) &&
        (!filter.status || row.status === filter.status) &&
        inPeriod(row.at),
    )
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
  const includedRooms = rooms.filter(
    (r) =>
      (!filter.platform || r.platform === filter.platform) &&
      (!filter.characterId || r.characterId === filter.characterId) &&
      (!filter.actorId || isMember(store, r.id, filter.actorId)),
  );
  const deliveries = store.list<OutboxRecord>('outbox').filter((row) => {
    const turn = store.get<Turn>('turns', row.payloadRef),
      room = turn ? roomMap.get(turn.roomId) : undefined,
      source = turn ? store.get<Turn>('turns', turn.sourceEventId + ':user') : undefined;
    const correlated = turn
      ? matching.some(
          (u) =>
            u.requestId ===
              (u.task === 'image'
                ? turn.sourceEventId
                : u.task === 'text'
                  ? turn.sourceEventId + ':text'
                  : '') &&
            (!filter.provider || !turn.modelRoute || turn.modelRoute.provider === filter.provider),
        )
      : false;
    return (
      (!filter.platform || row.destination.platform === filter.platform) &&
      (!filter.actorId ||
        (turn?.actorId ?? source?.actorId ?? source?.senderId) === filter.actorId) &&
      (!filter.characterId || room?.characterId === filter.characterId) &&
      inPeriod(turn?.at) &&
      (!(filter.provider || filter.task || filter.status) || correlated)
    );
  });
  const count = (rows: { status: string }[]) =>
    Object.fromEntries(
      [...new Set(rows.map((r) => r.status))]
        .sort()
        .map((status) => [status, rows.filter((r) => r.status === status).length]),
    );
  const characters = store
    .list<{ id: string; name: string; active: boolean; revision: number }>('characters')
    .filter((c) => c.active && (!filter.characterId || c.id === filter.characterId));
  return {
    capturedAt: now,
    filter,
    usage: {
      ...usageTotals(matching),
      status: count(matching),
      unreportedTokens: matching.filter(
        (r) => r.totalTokens == null && !['image', 'stt', 'tts'].includes(r.task ?? ''),
      ).length,
      uncertainReservations: matching.filter((r) => r.budgetState === 'uncertain').length,
      mockCalls: matching.filter(
        (r) => r.source === 'mock' || r.providerId === 'mock' || r.provider === 'mock',
      ).length,
    },
    costs: new Pricebook(store).aggregate(matching),
    rooms: includedRooms.map((r) => ({
      id: r.id,
      name: isMember(store, r.id, viewerId) ? r.name : '비공개 대화',
      platform: r.platform,
      characterId: r.characterId,
    })),
    activeCharacters: characters.map((c) => ({
      id: c.id,
      name: c.name,
      revision: c.revision,
      active: c.active,
      assignedRooms: includedRooms.filter((r) => r.characterId === c.id).length,
    })),
    budgets: new BudgetService(store)
      .rules()
      .filter(
        ({ value }) =>
          (!filter.actorId || !value.actorId || value.actorId === filter.actorId) &&
          (!filter.task || !value.task || value.task === filter.task),
      ),
    delivery: {
      timeBasis: 'source_recorded_at',
      usageCorrelation: 'exact_request_id',
      actions: deliveries.length,
      status: count(deliveries),
      unknown: deliveries.filter((d) => d.status === 'unknown').length,
      unknownTimestamp: deliveries.filter((d) => !store.get<Turn>('turns', d.payloadRef)).length,
    },
    errors: matching
      .filter((r) => r.status === 'failed' || r.status === 'unknown' || r.category)
      .slice(0, 20)
      .map((r) => ({
        id: r.id,
        at: r.at,
        provider: r.provider,
        category: r.category && /^[a-z_]{1,60}$/.test(r.category) ? r.category : r.status,
      })),
    records: matching
      .slice((filter.page - 1) * filter.pageSize, filter.page * filter.pageSize)
      .map((r) => ({
        id: r.id,
        at: r.at,
        provider: r.provider,
        model: r.model ?? null,
        task: r.task ?? null,
        actorId: r.actorId ?? null,
        platform: platform(r),
        characterId: r.characterId ?? null,
        status: r.status,
        totalTokens: r.totalTokens ?? null,
        images: r.images ?? null,
        audioSeconds: r.audioSeconds ?? null,
        source: r.source ?? 'unavailable',
      })),
    options: {
      actors: [...new Set(all.map((r) => r.actorId).filter((id): id is string => Boolean(id)))].map(
        (id) => ({
          id,
          name: store.get<{ id: string; name: string }>('users', id)?.name ?? '플랫폼 사용자',
        }),
      ),
      providers: [...new Set(all.map((r) => r.providerId ?? r.provider))],
      characters: store
        .list<{ id: string; name: string }>('characters')
        .map((c) => ({ id: c.id, name: c.name })),
    },
  };
}
