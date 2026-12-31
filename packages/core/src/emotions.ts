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
