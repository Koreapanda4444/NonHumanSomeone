import { z } from 'zod';
import type { Repository } from './ports.js';
export const compositionSchema = z
  .object({
    gapMs: z.number().int().min(0).max(3000).default(0),
    immediate: z.boolean().default(true),
    typing: z.boolean().default(true),
    frequency: z.number().int().min(0).max(100).default(0),
    maxPieces: z.number().int().min(1).max(3).default(3),
  })
  .strict();
export function compositionSettings(store: Repository, roomId: string) {
  return compositionSchema.parse(
    store.get<{ id: string; value: unknown }>('settings', 'message-composition:' + roomId)?.value ??
      {},
  );
}
export function composeMessages(
  text: string,
  seed: string,
  config: Pick<z.infer<typeof compositionSchema>, 'frequency' | 'maxPieces'>,
) {
  const sample = [...seed].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 100, 0);
  if (
    text.length < 120 ||
    sample >= config.frequency ||
    config.maxPieces === 1 ||
    /```|`|https?:\/\//u.test(text)
  )
    return [text];
  const units = text.split(/(?<=[.!?。！？])\s+(?=[\p{L}\p{N}])|\n\s*\n/gu).filter(Boolean);
  if (units.length < 2) return [text];
  const pieces: string[] = [];
  let current = '';
  const target = Math.ceil(text.length / config.maxPieces);
  for (const unit of units) {
    if (
      current &&
      current.length + unit.length + 1 > target &&
      pieces.length < config.maxPieces - 1
    ) {
      pieces.push(current);
      current = '';
    }
    current += (current ? ' ' : '') + unit;
  }
  if (current) pieces.push(current);
  return pieces.length ? pieces : [text];
}
/** Platform hard limits are independent of semantic messages and preserve grapheme clusters. */
export function platformChunks(text: string, limit: number) {
  if (limit < 2) throw Error('Chunk limit too small');
  const result: string[] = [];
  let part = '';
  for (const { segment } of new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(text)) {
    if (segment.length > limit) throw Error('Unsendable grapheme');
    if (part.length + segment.length > limit) {
      result.push(part);
      part = '';
    }
    part += segment;
  }
  if (part) result.push(part);
  return result;
}
