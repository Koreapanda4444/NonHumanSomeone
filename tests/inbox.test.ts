import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Inbox } from '../packages/core/src/inbox.js';
import { incomingSchema } from '../packages/core/src/types.js';
export const event = (id = 'e', room = 'r') =>
  incomingSchema.parse({
    eventId: id,
    platform: 'web',
    accountId: 'a',
    roomId: room,
    senderId: 'u',
    occurredAt: 1,
    text: 'hello',
  });
test('C07 duplicate events ten times process once and room sequence survives a new inbox', async () => {
  const s = new SqliteRepository();
  const inbox = new Inbox(s);
  const order: number[] = [];
  await Promise.all(
    Array.from({ length: 10 }, () =>
      inbox.receive(event(), async (r) => {
        order.push(r.sequence);
      }),
    ),
  );
  assert.deepEqual(order, [1]);
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      inbox.receive(event('e' + i), async (r) => {
        await Promise.resolve();
        order.push(r.sequence);
      }),
    ),
  );
  assert.deepEqual(
    order,
    Array.from({ length: 21 }, (_, i) => i + 1),
  );
  await new Inbox(s).receive(event('last'), async (r) => assert.equal(r.sequence, 22));
  s.close();
});
