import { BudgetService, usageReservationSchema, type UsageReservation } from './budgets.js';
import { Pricebook } from './pricing.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Repository } from './ports.js';
import type { ModelTask } from './models.js';
import type { ModelContext } from './types.js';
const amount = z.number().finite().nonnegative().nullable();
export const usageObservationSchema = z
  .object({
    inputTokens: amount.default(null),
    outputTokens: amount.default(null),
    totalTokens: amount.default(null),
    images: amount.default(null),
    audioSeconds: amount.default(null),
    source: z.enum(['reported', 'measured', 'mock', 'unavailable']).default('unavailable'),
  })
  .strict();
export type UsageObservation = z.infer<typeof usageObservationSchema>;
export const tokenUsage = (
  input: number | undefined | null,
  output: number | undefined | null,
  total: number | undefined | null,
  source: UsageObservation['source'] = 'reported',
): UsageObservation =>
  usageObservationSchema.parse({
    inputTokens: input ?? null,
    outputTokens: output ?? null,
    totalTokens:
      total ??
      (input !== undefined && input !== null && output !== undefined && output !== null
        ? input + output
        : null),
    source:
      source === 'mock'
        ? 'mock'
        : input == null && output == null && total == null
          ? 'unavailable'
          : source,
  });
export interface UsageRecord extends UsageObservation {
  id: string;
  provider: string;
  providerId?: string;
  model: string | null;
  task: ModelTask;
  at: number;
  tokens: number;
  status: 'reserved' | 'success' | 'failed' | 'cancelled' | 'unknown';
  actorId?: string;
  roomId?: string;
  characterId?: string;
  requestId?: string;
  durationMs?: number;
  category?: string;
  kind?: string;
  seconds?: number;
  attempt?: number;
  priceVersionId?: string | null;
  reservation?: UsageReservation;
  budgetState?: 'reserved' | 'settled' | 'uncertain';
}
export class UsageLedger {
  constructor(
    readonly store: Repository,
    readonly now = () => Date.now(),
  ) {}
  reserve(
    input: {
      id?: string;
      provider: string;
      providerId?: string;
      model?: string;
      task: ModelTask;
      context?: ModelContext;
      kind?: string;
      seconds?: number;
      attempt?: number;
      reservation?: UsageReservation;
    },
    observation: Partial<UsageObservation> = {},
  ) {
    input.reservation = usageReservationSchema.parse(input.reservation ?? {});
    return this.store.transaction(() => {
      const id = input.id ?? randomUUID(),
        c = input.context;
      const row: UsageRecord = {
        id,
        provider: input.provider,
        providerId: input.providerId ?? input.provider,
        model: input.model ?? null,
        task: input.task,
        kind: input.kind,
        at: this.now(),
        tokens: 0,
        status: 'reserved',
        actorId: c?.actorId,
        roomId: c?.temporary ? undefined : c?.roomId,
        characterId: c?.characterId,
        requestId: c?.temporary ? undefined : c?.requestId,
        seconds: input.seconds,
        attempt: input.attempt,
        ...usageObservationSchema.parse(observation),
        priceVersionId:
          new Pricebook(this.store).lookup(
            input.providerId ?? input.provider,
            input.model,
            input.task,
            this.now(),
          )?.id ?? null,
      };
      const reserved = {
        ...row,
        ...{
          inputTokens: input.reservation?.inputTokens ?? row.inputTokens,
          outputTokens: input.reservation?.outputTokens ?? row.outputTokens,
          totalTokens: input.reservation?.totalTokens ?? row.totalTokens,
          images: input.reservation?.images ?? row.images,
          audioSeconds: input.reservation?.audioSeconds ?? row.audioSeconds,
        },
      };
      const cost = new Pricebook(this.store).estimate(reserved);
      row.reservation = { ...input.reservation, cost: cost.amount, currency: cost.currency };
      row.budgetState = 'reserved';
      new BudgetService(this.store).check(row);
      this.store.put('usage', row);
      return row;
    });
  }
  observe(id: string, observation: Partial<UsageObservation>, tokens?: number) {
    const current = this.store.get<UsageRecord>('usage', id);
    if (!current) throw Error('Missing usage reservation');
    const existing = usageObservationSchema.parse({
      inputTokens: current.inputTokens,
      outputTokens: current.outputTokens,
      totalTokens: current.totalTokens,
      images: current.images,
      audioSeconds: current.audioSeconds,
      source: current.source,
    });
    const next = {
      ...current,
      ...usageObservationSchema.parse({ ...existing, ...observation }),
      ...(tokens === undefined ? {} : { tokens }),
    };
    this.store.put('usage', next);
    return next;
  }
  finish(id: string, status: UsageRecord['status'], category?: string) {
    const current = this.store.get<UsageRecord>('usage', id);
    if (!current) throw Error('Missing usage reservation');
    const next = {
      ...current,
      status,
      budgetState:
        (current.task === 'image'
          ? current.images != null
          : current.task === 'stt' || current.task === 'tts'
            ? current.audioSeconds != null
            : current.totalTokens != null) &&
        !(
          current.reservation?.cost != null &&
          new Pricebook(this.store).estimate(current).amount === null
        )
          ? ('settled' as const)
          : ('uncertain' as const),
      durationMs: Math.max(0, this.now() - current.at),
      ...(category && /^[a-z_]{1,60}$/.test(category) ? { category } : {}),
    };
    this.store.put('usage', next);
    return next;
  }
}
export function usageTotals(rows: Partial<UsageRecord>[]) {
  const sum = (key: keyof UsageObservation) => {
    const values = rows.map((r) => r[key]).filter((v): v is number => typeof v === 'number');
    return values.length ? values.reduce((a, b) => a + b, 0) : rows.length ? null : 0;
  };
  return {
    calls: rows.length,
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    totalTokens: sum('totalTokens'),
    images: sum('images'),
    audioSeconds: sum('audioSeconds'),
    unknownCalls: rows.filter((r) =>
      [r.totalTokens, r.images, r.audioSeconds].every((v) => v == null),
    ).length,
    cancelled: rows.filter((r) => r.status === 'cancelled').length,
    failed: rows.filter((r) => r.status === 'failed').length,
  };
}
