import { z } from 'zod';
import type { Decision } from './types.js';
export const responseBehaviorSchema = z.enum([
  'IGNORE',
  'REACT',
  'SHORT_REPLY',
  'REPLY',
  'FOLLOW_UP',
  'JOIN',
]);
export type ResponseBehavior = z.infer<typeof responseBehaviorSchema>;
export function withResponseBehavior(decision: Decision): Decision {
  return {
    ...decision,
    behavior:
      decision.behavior ??
      (decision.action === 'ignore' ? 'IGNORE' : decision.action === 'react' ? 'REACT' : 'REPLY'),
  };
}
