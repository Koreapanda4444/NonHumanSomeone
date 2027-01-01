import { z } from 'zod';
import type { Repository } from './ports.js';
import { ModelCatalog } from './models.js';
import type { TextTask } from './model-routing.js';
import { permissionChange } from './links.js';
const alias = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const fallbackPolicySchema = z
  .object({
    enabled: z.boolean().default(false),
    maxAttempts: z.number().int().min(1).max(3).default(3),
    pairs: z
      .array(
        z
          .object({
            id: alias,
            primary: alias,
            secondary: alias,
            tasks: z
              .array(z.enum(['text', 'summary', 'extraction']))
              .min(1)
              .max(3),
          })
          .strict(),
      )
      .max(20)
      .default([]),
  })
  .strict()
  .refine(
    (v) => new Set(v.pairs.map((p) => p.id)).size === v.pairs.length,
    'Duplicate fallback pair',
  );
export const fallbackConsentSchema = z
  .object({ enabled: z.boolean().default(false), pairIds: z.array(alias).max(20).default([]) })
  .strict()
  .refine((v) => !v.enabled || v.pairIds.length > 0, 'Select explicitly accepted provider pairs');
export class Fallbacks {
  constructor(readonly store: Repository) {}
  policy() {
    return fallbackPolicySchema.parse(
      this.store.get<{ id: string; value: unknown }>('settings', 'fallback-policy')?.value ?? {},
    );
  }
  setPolicy(value: unknown) {
    const policy = fallbackPolicySchema.parse(value),
      catalog = new ModelCatalog(this.store);
    for (const p of policy.pairs) {
      for (const task of p.tasks) {
        const a = catalog.require(p.primary, task),
          b = catalog.require(p.secondary, task);
        if (a.family !== 'text' || b.family !== 'text' || a.provider === b.provider)
          throw Error('Fallback requires two supported distinct providers');
      }
    }
    this.store.transaction(() => {
      this.store.put('settings', { id: 'fallback-policy', value: policy });
      permissionChange(this.store);
    });
    return policy;
  }
  consent(actorId: string) {
    return fallbackConsentSchema.parse(
      this.store.get<{ id: string; value: unknown }>('settings', 'fallback-consent:' + actorId)
        ?.value ?? {},
    );
  }
  available() {
    const catalog = new ModelCatalog(this.store);
    return this.policy().pairs.flatMap((p) => {
      try {
        return [
          { ...p, from: catalog.get(p.primary).provider, to: catalog.get(p.secondary).provider },
        ];
      } catch {
        return [];
      }
    });
  }
  setConsent(actorId: string, value: unknown) {
    const consent = fallbackConsentSchema.parse(value),
      available = new Set(this.available().map((p) => p.id));
    if (consent.pairIds.some((id) => !available.has(id))) throw Error('Fallback pair unavailable');
    this.store.transaction(() => {
      this.store.put('settings', { id: 'fallback-consent:' + actorId, value: consent });
      permissionChange(this.store);
    });
    return consent;
  }
  choose(actorId: string | undefined, primary: string, task: TextTask) {
    const policy = this.policy();
    if (!policy.enabled || !actorId || task === 'classification') return;
    const consent = this.consent(actorId);
    if (!consent.enabled) return;
    const pair = policy.pairs.find(
      (p) =>
        p.primary === primary &&
        (p.tasks as string[]).includes(task) &&
        consent.pairIds.includes(p.id),
    );
    if (!pair) return;
    try {
      return {
        pair,
        entry: new ModelCatalog(this.store).require(pair.secondary, task),
        maxAttempts: policy.maxAttempts,
      };
    } catch {
      return;
    }
  }
}
export function temporaryProviderFailure(error: unknown, outputStarted = false) {
  if (
    outputStarted ||
    !!(error && typeof error === 'object' && 'outputStarted' in error && error.outputStarted)
  )
    return false;
  return (
    error instanceof TypeError ||
    (error instanceof Error &&
      (error.name === 'TimeoutError' ||
        ('code' in error && ['transient', 'timeout', 'unavailable'].includes(String(error.code)))))
  );
}
