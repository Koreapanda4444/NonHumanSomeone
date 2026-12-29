import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, eventKey } from '../packages/core/src/types.js';
test('C26 cancellation aborts in-flight generation and prevents later delivery', async () => {
  const s = new SqliteRepository();
  let entered!: () => void;
  const ready = new Promise<void>((r) => {
    entered = r;
  });
  const e = new Engine(s, {
    name: 'wait',
    generate: async (input) => {
      entered();
      await new Promise<void>((r) => input.signal!.addEventListener('abort', () => r()));
      return { text: 'late reply.', tokens: 1 };
    },
  });
  const x = incomingSchema.parse({
    platform: 'web',
    eventId: 'e',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    occurredAt: 1,
    text: 'hello',
  });
  let sent = 0;
  const work = e.receive(x, async () => {
    sent++;
  });
  await ready;
  assert.throws(() => e.cancel(eventKey(x) + ':assistant', 'other'));
  e.cancel(eventKey(x) + ':assistant', 'u');
  assert.equal((await work)?.status, 'cancelled');
  assert.equal(sent, 0);
  s.close();
});
