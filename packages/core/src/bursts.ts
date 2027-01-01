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
      waiters: { resolve: (v: IncomingEvent | undefined) => void }[];
    }
  >();
  private seen = new Set<string>();
  constructor(
    private delay = 1500,
    private schedule: Timer = timer,
  ) {}
  push(e: IncomingEvent): Promise<IncomingEvent | undefined> {
    if (this.seen.has(eventKey(e))) return Promise.resolve(undefined);
    this.seen.add(eventKey(e));
    const key = JSON.stringify([roomKey(e), e.senderId, e.replyTo ?? '']);
    return new Promise((resolve) => {
      const g = this.groups.get(key) ?? { events: [], cancel: () => {}, waiters: [] };
      g.cancel();
      g.events.push(e);
      g.waiters.push({ resolve });
      g.cancel = this.schedule(this.delay, () => {
        this.groups.delete(key);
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
      });
      this.groups.set(key, g);
    });
  }
  cancel() {
    for (const g of this.groups.values()) {
      g.cancel();
      for (const w of g.waiters) w.resolve(undefined);
    }
    this.groups.clear();
    this.seen.clear();
  }
}
