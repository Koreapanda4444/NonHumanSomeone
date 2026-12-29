import { incomingSchema, type IncomingEvent, type Platform } from '../../core/src/types.js';
export function normalize(
  platform: Platform,
  input: Omit<IncomingEvent, 'platform'>,
): IncomingEvent {
  return incomingSchema.parse({ ...input, platform });
}
