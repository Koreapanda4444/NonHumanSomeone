import { DeliveryRejected } from './outbox.js';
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
export function platformChunks(text: string, limit: number, markdown = false) {
  if (limit < 2) throw Error('Chunk limit too small');
  const result: string[] = [];
  let part = '';
  const flush = () => {
    if (part) {
      result.push(part);
      part = '';
    }
  };
  const atom = (value: string) => {
    if (value.length > limit)
      throw new DeliveryRejected('Unsendable protected text', 'protected_text_limit');
    if (part.length + value.length > limit) flush();
    part += value;
  };
  const plain = (value: string) => {
    for (const { segment } of new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(value))
      atom(segment);
  };
  const pattern = markdown
    ? /```[^\n`]*\n[\s\S]*?(?:```|$)|https?:\/\/[^\s<>]+/gu
    : /https?:\/\/[^\s<>]+/gu;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    plain(text.slice(offset, match.index));
    const token = match[0];
    offset = match.index + token.length;
    if (token.startsWith('http')) {
      if (token.length > limit)
        throw new DeliveryRejected('URL exceeds platform limit', 'protected_text_limit');
      atom(token);
      continue;
    }
    if (token.length <= limit) {
      atom(token);
      continue;
    }
    flush();
    const first = token.indexOf('\n'),
      open = token.slice(0, first + 1),
      body = token.slice(first + 1).replace(/```$/u, ''),
      capacity = limit - open.length - 4;
    let content = '';
    const close = () => {
      if (content) {
        result.push(open + content + (content.endsWith('\n') ? '```' : '\n```'));
        content = '';
      }
    };
    for (const line of body.match(/[^\n]*(?:\n|$)/gu) ?? []) {
      if (!line) continue;
      if (line.length > capacity)
        throw new DeliveryRejected('Code line exceeds platform limit', 'protected_text_limit');
      if (content.length + line.length > capacity) close();
      content += line;
    }
    close();
  }
  plain(text.slice(offset));
  flush();
  return result;
}
