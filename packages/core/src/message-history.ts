import { z } from 'zod';
import type { Turn } from './engine.js';
export const historyPageSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
    before: z.coerce.number().int().nonnegative().optional(),
    from: z.coerce.number().int().nonnegative().optional(),
    around: z.string().min(1).max(1000).optional(),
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
  if (page.around) {
    if (page.before !== undefined || page.from !== undefined) throw Error('Use one cursor');
    const index = visible.findIndex((t) => t.id === page.around);
    if (index < 0) return [];
    const limit = page.limit ?? 50;
    const start = Math.max(0, Math.min(index - Math.floor(limit / 2), visible.length - limit));
    return visible.slice(start, start + limit);
  }
  return page.limit === undefined ? visible : visible.slice(-page.limit);
}

const messageSearchSchema = z
  .object({
    q: z.string().max(200).default(''),
    sender: z.string().max(1000).optional(),
    fromAt: z.coerce.number().int().nonnegative().optional(),
    untilAt: z.coerce.number().int().nonnegative().optional(),
    offset: z.coerce.number().int().min(0).max(100000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict()
  .refine(
    (x) => x.fromAt === undefined || x.untilAt === undefined || x.fromAt < x.untilAt,
    'Invalid period',
  );
export function searchMessages(readable: Turn[], query: unknown) {
  const input = messageSearchSchema.parse(query),
    q = input.q.normalize('NFC').toLocaleLowerCase();
  const rows = readable
    .filter(
      (t) =>
        (t.role === 'user' || t.status === 'sent') &&
        t.text.normalize('NFC').toLocaleLowerCase().includes(q) &&
        (!input.sender ||
          (input.sender === 'role:assistant'
            ? t.role === 'assistant'
            : t.senderId === input.sender || t.actorId === input.sender)) &&
        (input.fromAt === undefined || t.at >= input.fromAt) &&
        (input.untilAt === undefined || t.at < input.untilAt),
    )
    .sort((a, b) => b.sequence - a.sequence);
  return {
    total: rows.length,
    items: rows.slice(input.offset, input.offset + input.limit).map((t) => ({
      id: t.id,
      senderId: t.senderId,
      actorId: t.actorId,
      role: t.role,
      at: t.at,
      sequence: t.sequence,
      text: t.text.slice(0, 240),
    })),
    offset: input.offset,
    limit: input.limit,
  };
}
