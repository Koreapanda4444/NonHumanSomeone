import { z } from 'zod';
import type { Turn } from './engine.js';
export const historyPageSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
    before: z.coerce.number().int().nonnegative().optional(),
    from: z.coerce.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((x) => x.before === undefined || x.from === undefined, 'Use before or from');
/** Cursors are room sequences, never wall clock timestamps or display names. */
export function historyPage(turns: Turn[], query: unknown, now: number, cap: number) {
  const page = historyPageSchema.parse(query);
  const visible = turns
    .filter(
      (t) =>
        !t.deleted &&
        t.expiresAt > now &&
        t.rating <= cap &&
        (page.before === undefined || t.sequence < page.before) &&
        (page.from === undefined || t.sequence >= page.from),
    )
    .sort((a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id));
  return page.limit === undefined ? visible : visible.slice(-page.limit);
}
