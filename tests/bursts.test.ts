import test from 'node:test';
import assert from 'node:assert/strict';
import { BurstBuffer, type Timer } from '../packages/core/src/bursts.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C26 bursts combine only same sender room and reply target; shutdown resolves pending input', async () => {
  const tasks = new Map<number, () => void>();
  let id = 0;
  const timer: Timer = (_ms, f) => {
    const i = ++id;
    tasks.set(i, f);
    return () => {
      tasks.delete(i);
    };
  };
  const b = new BurstBuffer(1500, timer);
  const e = incomingSchema.parse({
    platform: 'discord',
    eventId: '1',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    occurredAt: 1,
    text: 'a',
  });
  const a = b.push(e),
    c = b.push({ ...e, eventId: '2', text: 'b' }),
    d = b.push({ ...e, eventId: '3', senderId: 'other' });
  for (const f of [...tasks.values()]) f();
  assert.equal((await a)?.text, 'a\nb');
  assert.equal(await c, undefined);
  assert.equal((await d)?.senderId, 'other');
  const pending = b.push({ ...e, eventId: '4' });
  b.cancel();
  assert.equal(await pending, undefined);
});
