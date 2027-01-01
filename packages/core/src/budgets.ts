import { z } from 'zod';
import type { Repository } from './ports.js';
import { modelTaskSchema, type ModelTask } from './models.js';
import type { UsageRecord } from './usage.js';
import { Pricebook } from './pricing.js';
import { Timezones, localParts } from './timezones.js';
const limit = z.number().finite().nonnegative().nullable().default(null),
  integer = z.number().int().nonnegative().nullable().default(null);
export const budgetLimitsSchema = z
  .object({
    dailyCalls: integer,
    dailyTokens: integer,
    dailyImages: integer,
    dailyAudioSeconds: limit,
    dailyCost: limit,
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
  })
  .strict();
export const budgetInputSchema = budgetLimitsSchema
  .extend({
    scope: z.enum(['server', 'user', 'task', 'personal']),
    actorId: z.string().min(1).max(300).optional(),
    task: modelTaskSchema.optional(),
  })
  .strict()
  .superRefine((r, c) => {
    if (
      ['user', 'personal'].includes(r.scope) !== !!r.actorId ||
      (r.scope === 'task') !== !!r.task ||
      (r.dailyCost !== null && !r.currency)
    )
      c.addIssue({ code: 'custom', message: 'Budget scope and target/currency must agree' });
  });
export type BudgetRule = z.infer<typeof budgetInputSchema>;
export const usageReservationSchema = z
  .object({
    totalTokens: z.number().int().nonnegative().optional(),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    images: z.number().int().nonnegative().optional(),
    audioSeconds: z.number().finite().nonnegative().optional(),
    cost: z.number().finite().nonnegative().nullable().optional(),
    currency: z.string().nullable().optional(),
  })
  .strict();
export interface UsageReservation {
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  images?: number;
  audioSeconds?: number;
  cost?: number | null;
  currency?: string | null;
}
export class BudgetService {
  constructor(readonly store: Repository) {}
  rules() {
    return this.store
      .list<{ id: string; value: unknown }>('settings')
      .filter((r) => r.id.startsWith('budget-rule:'))
      .map((r) => ({ id: r.id, value: budgetInputSchema.parse(r.value) }));
  }
  put(value: unknown) {
    const rule = budgetInputSchema.parse(value),
      id = 'budget-rule:' + JSON.stringify([rule.scope, rule.actorId ?? '', rule.task ?? '']);
    this.store.put('settings', { id, value: rule });
    return rule;
  }
  private applies(rule: BudgetRule, row: Partial<UsageRecord>) {
    return (
      ((rule.scope !== 'user' && rule.scope !== 'personal') || rule.actorId === row.actorId) &&
      (rule.scope !== 'task' || rule.task === row.task)
    );
  }
  private relevant(metric: 'totalTokens' | 'images' | 'audioSeconds', r: Partial<UsageRecord>) {
    return metric === 'images'
      ? r.task === 'image' || r.kind === 'image'
      : metric === 'audioSeconds'
        ? r.task === 'stt' || r.task === 'tts' || r.kind === 'speech'
        : !['image', 'stt', 'tts'].includes(r.task ?? '') &&
          !['image', 'speech'].includes(r.kind ?? '');
  }
  private amount(r: Partial<UsageRecord>, metric: 'totalTokens' | 'images' | 'audioSeconds') {
    if (!this.relevant(metric, r)) return 0;
    return r[metric] ?? r.reservation?.[metric] ?? null;
  }
  check(candidate: UsageRecord) {
    const rules = this.rules();
    if (!rules.length) return;
    const zone = new Timezones(this.store).server(),
      day = (at: number) => {
        if (zone === 'UTC') return String(Math.floor(at / 86400000));
        const p = localParts(at, zone);
        return p.year + '-' + p.month + '-' + p.day;
      };
    const candidateDay = day(candidate.at);
    const rows = this.store.list<UsageRecord>('usage').filter((r) => day(r.at) === candidateDay);
    for (const { value: rule } of rules) {
      if (!this.applies(rule, candidate)) continue;
      const matching = rows.filter((r) => this.applies(rule, r));
      if (rule.dailyCalls !== null && matching.length + 1 > rule.dailyCalls)
        throw Error('quota_exceeded');
      for (const [metric, key] of [
        ['totalTokens', 'dailyTokens'],
        ['images', 'dailyImages'],
        ['audioSeconds', 'dailyAudioSeconds'],
      ] as const) {
        const cap = rule[key];
        if (cap === null) continue;
        const values = [...matching, candidate].map((r) => this.amount(r, metric));
        if (values.some((v) => v === null)) throw Error('quota_usage_unknown');
        if (values.reduce<number>((a, b) => a + (b ?? 0), 0) > cap) throw Error('quota_exceeded');
      }
      if (rule.dailyCost !== null) {
        let cost = 0;
        for (const row of [...matching, candidate]) {
          const actual = new Pricebook(this.store).estimate(row),
            amount = actual.amount ?? row.reservation?.cost,
            currency = actual.amount === null ? row.reservation?.currency : actual.currency;
          if (amount == null || currency !== rule.currency) throw Error('quota_cost_unknown');
          cost += amount;
        }
        if (cost > rule.dailyCost) throw Error('quota_exceeded');
      }
    }
  }
  recover() {
    for (const row of this.store.list<UsageRecord>('usage'))
      if (row.status === 'reserved')
        this.store.put('usage', { ...row, status: 'unknown', budgetState: 'uncertain' });
  }
  own(actorId: string, now = Date.now()) {
    const zone = new Timezones(this.store).server(),
      day = (at: number) => {
        if (zone === 'UTC') return String(Math.floor(at / 86400000));
        const p = localParts(at, zone);
        return p.year + '-' + p.month + '-' + p.day;
      };
    return {
      timezone: zone,
      rules: this.rules().filter((r) => !r.value.actorId || r.value.actorId === actorId),
      usage: this.store
        .list<UsageRecord>('usage')
        .filter((r) => r.actorId === actorId && day(r.at) === day(now)),
    };
  }
}
