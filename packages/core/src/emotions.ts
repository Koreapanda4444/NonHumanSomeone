import { z } from 'zod';
const level = (baseline: number) => z.number().finite().min(0).max(100).default(baseline);
export const emotionSchema = z
  .object({
    joy: level(20),
    sadness: level(0),
    surprise: level(0),
    embarrassment: level(0),
    tension: level(10),
    anticipation: level(15),
    irritation: level(0),
    calm: level(60),
    fatigue: level(10),
    interest: level(40),
  })
  .strict();
export type EmotionVector = z.infer<typeof emotionSchema>;
export const emotionBaseline = () => emotionSchema.parse({});
export function emotionDeltas(text: string, intent: string): Partial<EmotionVector> {
  const delta: Partial<EmotionVector> = {};
  if (/기쁘|신나|좋아|완성|성공/u.test(text)) delta.joy = 6;
  if (/슬프|속상|힘들|괴롭/u.test(text)) delta.sadness = 5;
  if (/깜짝|놀랐|대박/u.test(text)) delta.surprise = 7;
  if (/민망|당황|부끄/u.test(text)) delta.embarrassment = 5;
  if (/기대|기다려져|설레/u.test(text)) delta.anticipation = 5;
  if (/짜증|화나/u.test(text)) delta.irritation = 4;
  if (/피곤|졸려|지쳤/u.test(text)) delta.fatigue = 4;
  if (/쉬|차분|괜찮아/u.test(text)) delta.calm = 6;
  if (intent === 'question') delta.interest = 5;
  if (intent === 'serious') {
    delta.tension = 4;
    delta.calm = (delta.calm ?? 0) + 3;
  }
  if (intent === 'ending') {
    delta.calm = 3;
    delta.interest = -2;
  }
  if (/다른\s*(?:얘기|이야기|주제)|화제\s*전환/u.test(text)) {
    delta.interest = 2;
    delta.surprise = 2;
  }
  return delta;
}
export function sensitiveDeltas(
  delta: Partial<EmotionVector>,
  traits: { volatility: number; empathy: number; seriousness: number },
  intent: string,
): Partial<EmotionVector> {
  const result: Partial<EmotionVector> = {};
  const social = new Set(['sadness', 'embarrassment', 'calm', 'tension']);
  for (const [key, value] of Object.entries(delta)) {
    const emotional =
      (0.5 + traits.volatility / 100) * (social.has(key) ? 0.75 + traits.empathy / 200 : 1);
    const context =
      intent === 'serious' && ['joy', 'surprise'].includes(key)
        ? 0.2
        : intent !== 'serious' && key === 'joy'
          ? 1 - traits.seriousness / 400
          : 1;
    result[key as keyof EmotionVector] = Math.max(-10, Math.min(10, value * emotional * context));
  }
  const total = Object.values(result).reduce((sum, value) => sum + Math.abs(value), 0);
  if (total > 30)
    for (const key of Object.keys(result) as (keyof EmotionVector)[])
      result[key] = (result[key]! * 30) / total;
  return result;
}
export function decayEmotions(vector: EmotionVector, updatedAt: number, now: number) {
  if (!Number.isFinite(now) || !Number.isFinite(updatedAt)) throw Error('Invalid state clock');
  const baseline = emotionBaseline(),
    factor = 2 ** (-Math.max(0, now - updatedAt) / 3600000),
    result = { ...vector };
  for (const key of Object.keys(result) as (keyof EmotionVector)[])
    result[key] = Math.max(
      0,
      Math.min(100, baseline[key] + (vector[key] - baseline[key]) * factor),
    );
  return result;
}
