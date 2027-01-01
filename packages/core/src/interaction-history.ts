import type { Repository, Room } from './ports.js';
import { terms } from './search.js';
interface InteractionHistoryRecord {
  id: string;
  actorId: string;
  characterId: string;
  roomId: string;
  firstAt: number;
  lastAt: number;
  count: number;
  topics: string[];
}
export class InteractionHistory {
  constructor(readonly store: Repository) {}
  private key(actorId: string, room: Room) {
    return 'actor-interaction:' + JSON.stringify([actorId, room.characterId, room.id]);
  }
  read(actorId: string, room: Room) {
    const r = this.store.get<InteractionHistoryRecord>('settings', this.key(actorId, room));
    return r
      ? { firstAt: r.firstAt, lastAt: r.lastAt, count: r.count, topics: r.topics }
      : { firstAt: null, lastAt: null, count: 0, topics: [] };
  }
  record(
    actorId: string,
    room: Room,
    eventId: string,
    at: number,
    text: string,
    excluded: string[] = [],
  ) {
    return this.store.transaction(() => {
      const id = this.key(actorId, room),
        marker = 'actor-interaction-event:' + JSON.stringify([id, eventId]);
      if (this.store.get('settings', marker)) return this.read(actorId, room);
      const old = this.store.get<InteractionHistoryRecord>('settings', id),
        excludedTerms = new Set(excluded.flatMap((v) => [...terms(v)]));
      const topics = [
        ...new Set(
          [...terms(text)]
            .filter((t) => !excludedTerms.has(t) && !t.startsWith('@'))
            .slice(0, 6)
            .concat(old?.topics ?? []),
        ),
      ].slice(0, 12);
      this.store.put('settings', {
        id,
        actorId,
        characterId: room.characterId,
        roomId: room.id,
        firstAt: Math.min(old?.firstAt ?? at, at),
        lastAt: Math.max(old?.lastAt ?? at, at),
        count: (old?.count ?? 0) + 1,
        topics,
      });
      this.store.put('settings', {
        id: marker,
        actorId,
        roomId: room.id,
        characterId: room.characterId,
      });
      return this.read(actorId, room);
    });
  }
  clear(actorId: string, room: Room) {
    for (const row of this.store.list<{
      id: string;
      actorId?: string;
      roomId?: string;
      characterId?: string;
    }>('settings'))
      if (
        row.id.startsWith('actor-interaction') &&
        row.actorId === actorId &&
        row.roomId === room.id &&
        row.characterId === room.characterId
      )
        this.store.remove('settings', row.id);
    return this.read(actorId, room);
  }
}
