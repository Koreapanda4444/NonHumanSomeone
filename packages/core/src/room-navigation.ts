import type { Repository, Room } from './ports.js';
import type { Turn } from './engine.js';
import { isMember } from './scopes.js';
import { z } from 'zod';
export const navigationSchema = z
  .object({ pinned: z.boolean().optional(), archived: z.boolean().optional() })
  .strict();
type Preference = z.infer<typeof navigationSchema> & {
  id: string;
  roomId: string;
  actorId: string;
};
export class RoomNavigation {
  private temporary = new Map<string, Preference>();
  constructor(
    private store: Repository,
    private turns: (id: string) => Turn[],
    private now = () => Date.now(),
  ) {}
  private key(actorId: string, roomId: string) {
    return `room-navigation:${JSON.stringify([actorId, roomId])}`;
  }
  set(actorId: string, room: Room, value: unknown) {
    if (!isMember(this.store, room.id, actorId)) throw new Error('Room not found');
    const id = this.key(actorId, room.id),
      patch = navigationSchema.parse(value);
    const old =
      room.kind === 'temporary'
        ? this.temporary.get(id)
        : this.store.get<Preference>('settings', id);
    const next = { ...old, ...patch, id, roomId: room.id, actorId };
    if (room.kind === 'temporary') this.temporary.set(id, next);
    else this.store.put('settings', next);
    return next;
  }
  list(actorId: string) {
    return this.store
      .list<Room>('rooms')
      .filter((r) => isMember(this.store, r.id, actorId))
      .map((room) => {
        const id = this.key(actorId, room.id),
          preference =
            room.kind === 'temporary'
              ? this.temporary.get(id)
              : this.store.get<Preference>('settings', id);
        const lastActivityAt = this.turns(room.id)
          .filter((t) => !t.deleted && t.expiresAt > this.now())
          .reduce((latest, t) => Math.max(latest, t.at), room.createdAt ?? 0);
        return {
          ...room,
          pinned: preference?.pinned ?? false,
          archived: preference?.archived ?? room.archived ?? false,
          lastActivityAt,
        };
      })
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.lastActivityAt - a.lastActivityAt ||
          a.id.localeCompare(b.id),
      );
  }
}
