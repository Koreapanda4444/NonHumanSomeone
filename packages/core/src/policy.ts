import type { Rating } from './types.js';
export const ratings = [0, 12, 15, 17] as const;
export function ceiling(...values: unknown[]): Rating {
  return Math.min(
    ...values.map((v) =>
      typeof v === 'number' && (ratings as readonly number[]).includes(v) ? v : 0,
    ),
  ) as Rating;
}
export function classify(text: string): Rating | 'unsupported' {
  if (/(?:노골적.*성행위|성기.*묘사|sexual intercourse|pornographic|분류\s*19)/iu.test(text))
    return 'unsupported';
  if (/(?:심리\s*스릴러|극심한\s*긴장)/u.test(text)) return 17;
  if (/(?:살인\s*사건|심각한\s*폭력|잔혹)/u.test(text)) return 15;
  if (/(?:공포|유령|갈등)/u.test(text)) return 12;
  return 0;
}
export function permitted(text: string, cap: Rating) {
  const rating = classify(text);
  return rating !== 'unsupported' && rating <= cap;
}
