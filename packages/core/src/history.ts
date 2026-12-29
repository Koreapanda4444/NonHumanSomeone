import type { Room } from './ports.js';
import type { Turn } from './engine.js';
import type { Rating } from './types.js';
export function recent(turns: Turn[], room: Room, now: number, cap: Rating, limit = 20) {
  return turns
    .filter(
      (t) =>
        t.roomId === room.id &&
        t.segment === room.segment &&
        !t.deleted &&
        t.expiresAt > now &&
        t.rating <= cap &&
        t.status === 'sent',
    )
    .sort((a, b) => a.sequence - b.sequence)
    .slice(-Math.max(0, limit))
    .filter(() => limit > 0);
}
