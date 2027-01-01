import { eventKey, roomKey, type IncomingEvent } from './types.js';
export type Timer = (delay: number, run: () => void) => () => void;
const timer: Timer = (delay, run) => {
  const id = setTimeout(run, delay);
  return () => clearTimeout(id);
};
export class BurstBuffer {
  private groups = new Map<
    string,
    {
      events: IncomingEvent[];
      cancel: () => void;
      flush: () => void;
      waiters: { resolve: (v: IncomingEvent | undefined) => void }[];
    }
  >();
  private seen = new Map<string, number>();
  private pendingIds = new Set<string>();
  private prune() {
    const now = Date.now();
    for (const [id, expires] of this.seen) if (expires <= now) this.seen.delete(id);
    while (this.seen.size > 4096) this.seen.delete(this.seen.keys().next().value!);
  }
  stats() {
    this.prune();
    return {
      groups: this.groups.size,
      pendingIds: this.pendingIds.size,
      recentIds: this.seen.size,
      timers: this.groups.size,
    };
  }
  constructor(
    private delay = 1500,
    private schedule: Timer = timer,
  ) {}
  push(e: IncomingEvent): Promise<IncomingEvent | undefined> {
    this.prune();
    if (this.pendingIds.has(eventKey(e)) || this.seen.has(eventKey(e)))
      return Promise.resolve(undefined);
    this.pendingIds.add(eventKey(e));
    const key = JSON.stringify([roomKey(e), e.senderId, e.replyTo ?? '']);
    return new Promise((resolve) => {
      if (!this.groups.has(key) && this.groups.size >= 1024)
        this.groups.values().next().value!.flush();
      const g = this.groups.get(key) ?? {
        events: [],
        cancel: () => {},
        flush: () => {},
        waiters: [],
      };
      g.cancel();
      g.events.push(e);
      g.waiters.push({ resolve });
      g.flush = () => {
        if (this.groups.get(key) !== g) return;
        g.cancel();
        this.groups.delete(key);
        for (const original of g.events) {
          this.pendingIds.delete(eventKey(original));
          this.seen.set(eventKey(original), Date.now() + 60000);
        }
        this.prune();
        const merged = {
          ...g.events[0]!,
          mentioned: g.events.some((event) => event.mentioned),
          mentionTargets: [...new Set(g.events.flatMap((event) => event.mentionTargets ?? []))],
          replyToBot: g.events.some((event) => event.replyToBot),
          direct: g.events.some((event) => event.direct),
          sourceEventIds: [
            ...new Set(g.events.flatMap((event) => event.sourceEventIds ?? [event.eventId])),
          ],
          text: g.events.map((x) => x.text).join('\n'),
          attachments:
            g.events.flatMap((x) => x.attachments).length <= 5
              ? g.events.flatMap((x) => x.attachments)
              : [],
          attachmentIssues: [
            ...g.events.flatMap((x) => x.attachmentIssues ?? []),
            ...(g.events.flatMap((x) => x.attachments).length > 5
              ? [
                  {
                    index: 0,
                    reason: '연속 메시지의 첨부 파일은 합쳐서 최대 5개까지야. 나눠서 다시 보내줘.',
                  },
                ]
              : []),
          ].slice(0, 6),
        };
        g.waiters.forEach((w, i) => w.resolve(i === 0 ? merged : undefined));
      };
      this.groups.set(key, g);
      if (g.events.length >= 20) g.flush();
      else g.cancel = this.schedule(this.delay, g.flush);
    });
  }
  cancel() {
    for (const g of this.groups.values()) {
      g.cancel();
      for (const w of g.waiters) w.resolve(undefined);
    }
    this.groups.clear();
    this.seen.clear();
    this.pendingIds.clear();
  }
}
