import { eventKey, roomKey, type IncomingEvent } from './types.js';
import type { Repository } from './ports.js';
export interface InboxRecord {
  id: string;
  event: IncomingEvent;
  sequence: number;
  status: 'received' | 'processing' | 'done' | 'failed';
  reasonCode?: string;
}
export class RoomQueue {
  private tails = new Map<string, Promise<unknown>>();
  run<T>(room: string, work: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(room) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(work);
    this.tails.set(room, next);
    void next
      .finally(() => {
        if (this.tails.get(room) === next) this.tails.delete(room);
      })
      .catch(() => {});
    return next;
  }
  async drain() {
    await Promise.allSettled(this.tails.values());
  }
}
export class Inbox {
  readonly queue = new RoomQueue();
  constructor(private store: Repository) {}
  async receive<T>(
    event: IncomingEvent,
    work: (record: InboxRecord) => Promise<T>,
    accepted?: (record: InboxRecord) => void,
  ): Promise<T | undefined> {
    const record = this.store.transaction(() => {
      const id = eventKey(event);
      if (this.store.get('inbox', id)) return;
      const key = 'sequence:' + roomKey(event);
      const value = this.store.get<{ id: string; value: number }>('settings', key)?.value ?? 0;
      this.store.put('settings', { id: key, value: value + 1 });
      const r: InboxRecord = { id, event, sequence: value + 1, status: 'received' };
      this.store.put('inbox', r);
      accepted?.(r);
      return r;
    });
    if (!record) return;
    return this.queue.run(roomKey(event), async () => {
      const current = this.store.get<InboxRecord>('inbox', record.id);
      if (!current) return;
      this.store.put('inbox', { ...current, status: 'processing' });
      try {
        const result = await work(current);
        const latest = this.store.get<InboxRecord>('inbox', record.id);
        if (latest) this.store.put('inbox', { ...latest, status: 'done' });
        return result;
      } catch (e) {
        const latest = this.store.get<InboxRecord>('inbox', record.id);
        if (latest) this.store.put('inbox', { ...latest, status: 'failed' });
        throw e;
      }
    });
  }
  pending() {
    return this.store.list<InboxRecord>('inbox').filter((x) => x.status === 'received');
  }
}
