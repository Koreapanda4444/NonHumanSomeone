import type { IncomingEvent, Decision } from './types.js';
import type { Room } from './ports.js';
import type { Character } from './characters.js';
export interface AutonomyInput {
  event: IncomingEvent;
  room: Room;
  character: Character;
  now: number;
}
/** Optional local evaluator. Absent or failed evaluators leave autonomous participation off. */
export interface AutonomyPort {
  evaluate(input: AutonomyInput): Decision | undefined | Promise<Decision | undefined>;
}
