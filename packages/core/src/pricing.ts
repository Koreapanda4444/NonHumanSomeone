import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Repository } from './ports.js';
import { modelTaskSchema, type ModelTask } from './models.js';
import type { UsageRecord } from './usage.js';
import { localParts, timezoneSchema } from './timezones.js';
const price = z.number().finite().min(0).max(1000000).nullable().default(null);
export const priceInputSchema = z
  .object({
    provider: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    model: z.string().min(1).max(160),
    task: z.union([modelTaskSchema, z.literal('*')]).default('*'),
    currency: z.string().regex(/^[A-Z]{3}$/),
    effectiveAt: z.number().finite().int().min(-8640000000000000).max(8640000000000000),
    inputPerMillion: price,
    outputPerMillion: price,
    totalPerMillion: price,
    perImage: price,
    perAudioSecond: price,
  })
  .strict()
  .refine(
    (v) =>
      [v.inputPerMillion, v.outputPerMillion, v.totalPerMillion, v.perImage, v.perAudioSecond].some(
        (n) => n !== null,
      ) &&
      !(v.totalPerMillion !== null && (v.inputPerMillion !== null || v.outputPerMillion !== null)),
    'Provide at least one rate; total token rates cannot be mixed with input/output token rates',
  );
export type PriceInput = z.infer<typeof priceInputSchema>;
export interface PriceVersion extends PriceInput {
  id: string;
  version: number;
  publishedAt: number;
}
export class Pricebook {
  constructor(
    readonly store: Repository,
    readonly now = () => Date.now(),
  ) {}
  list() {
    return this.store
      .list<{ id: string; value: PriceVersion }>('settings')
      .filter((r) => r.id.startsWith('price-version:'))
      .map((r) => r.value)
      .sort((a, b) => a.publishedAt - b.publishedAt || a.version - b.version);
  }
  add(value: unknown) {
    const input = priceInputSchema.parse(value),
      version =
        1 +
        Math.max(
          0,
          ...this.list()
            .filter(
              (r) =>
                r.provider === input.provider && r.model === input.model && r.task === input.task,
            )
            .map((r) => r.version),
        );
    const entry: PriceVersion = { ...input, id: randomUUID(), version, publishedAt: this.now() };
    this.store.put('settings', { id: 'price-version:' + entry.id, value: entry });
    return entry;
  }
  lookup(provider: string, model: string | null | undefined, task: ModelTask, at: number) {
    return this.list()
      .filter(
        (p) =>
          p.provider === provider &&
          p.model === model &&
          (p.task === task || p.task === '*') &&
          p.effectiveAt <= at &&
          p.publishedAt <= at,
      )
      .sort(
        (a, b) =>
          Number(b.task === task) - Number(a.task === task) ||
          b.effectiveAt - a.effectiveAt ||
          b.publishedAt - a.publishedAt ||
          b.version - a.version,
      )[0];
  }
  estimate(row: Partial<UsageRecord>) {
    const provider = row.providerId ?? row.provider?.replace(/:(?:image|stt|tts)$/, ''),
      rate =
        row.priceVersionId === null
          ? undefined
          : row.priceVersionId
            ? this.list().find((r) => r.id === row.priceVersionId)
            : provider && row.task
              ? this.lookup(provider, row.model, row.task, row.at ?? 0)
              : undefined;
    const unknown = (reason: string) => ({
      amount: null,
      currency: rate?.currency ?? null,
      priceVersionId: rate?.id ?? null,
      reason,
    });
    if (!rate) return unknown('rate_unregistered');
    if (!row.task) return unknown('task_unknown');
    let cost = 0;
    const charge = (units: number | null | undefined, value: number | null, divisor = 1) => {
      if (units == null || value === null) return false;
      cost += (units * value) / divisor;
      return true;
    };
    if (row.task === 'image') {
      if (!charge(row.images, rate.perImage))
        return unknown(row.images == null ? 'usage_unreported' : 'rate_incomplete');
    } else if (row.task === 'stt' || row.task === 'tts') {
      if (!charge(row.audioSeconds, rate.perAudioSecond))
        return unknown(row.audioSeconds == null ? 'usage_unreported' : 'rate_incomplete');
    } else if (rate.totalPerMillion !== null) {
      if (!charge(row.totalTokens, rate.totalPerMillion, 1000000))
        return unknown('usage_unreported');
    } else {
      if (!charge(row.inputTokens, rate.inputPerMillion, 1000000))
        return unknown(row.inputTokens == null ? 'usage_unreported' : 'rate_incomplete');
      if (row.task !== 'embedding' && !charge(row.outputTokens, rate.outputPerMillion, 1000000))
        return unknown(row.outputTokens == null ? 'usage_unreported' : 'rate_incomplete');
    }
    return { amount: cost, currency: rate.currency, priceVersionId: rate.id, reason: null };
  }
  aggregate(rows: Partial<UsageRecord>[]) {
    const knownByCurrency: Record<string, number> = {};
    let unknownCalls = 0;
    for (const row of rows) {
      const cost = this.estimate(row);
      if (cost.amount === null || !cost.currency) unknownCalls++;
      else knownByCurrency[cost.currency] = (knownByCurrency[cost.currency] ?? 0) + cost.amount;
    }
    const currencies = Object.keys(knownByCurrency);
    return {
      knownByCurrency,
      unknownCalls,
      total:
        unknownCalls === 0 && currencies.length === 1
          ? { amount: knownByCurrency[currencies[0]!]!, currency: currencies[0]! }
          : null,
      billedCost: null,
    };
  }
  groups(rows: UsageRecord[], timezone: string, period: 'day' | 'month') {
    timezone = timezoneSchema.parse(timezone);
    const groups = new Map<string, UsageRecord[]>();
    for (const r of rows) {
      const p = localParts(r.at, timezone),
        key = p.year + '-' + p.month + (period === 'day' ? '-' + p.day : '');
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, rows]) => ({ period, rows }));
  }
}
