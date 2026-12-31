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
test('C61 later direct calls and all original IDs survive scoped burst merging', async () => {
  const tasks = new Map<number, () => void>();
  let next = 0;
  const buffer = new BurstBuffer(1500, (_delay, work) => {
    const id = ++next;
    tasks.set(id, work);
    return () => {
      tasks.delete(id);
    };
  });
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'channel',
    threadId: 'thread',
    senderId: 'a',
    eventId: 'first',
    occurredAt: 1,
    direct: false,
    text: '일반 메시지',
  });
  const first = buffer.push(event);
  const second = buffer.push({
    ...event,
    eventId: 'mention',
    mentioned: true,
    replyToBot: true,
    text: '실제 봇 호출',
  });
  const duplicate = buffer.push({ ...event, eventId: 'mention', mentioned: true });
  const otherThread = buffer.push({ ...event, eventId: 'thread-two', threadId: 'other' });
  const otherReply = buffer.push({ ...event, eventId: 'reply-two', replyTo: 'someone-else' });
  const otherAccount = buffer.push({ ...event, eventId: 'account-two', accountId: 'other-bot' });
  for (const work of [...tasks.values()]) work();
  const merged = await first;
  assert.equal(merged?.mentioned, true);
  assert.equal(merged?.replyToBot, true);
  assert.deepEqual(merged?.sourceEventIds, ['first', 'mention']);
  assert.equal(await second, undefined);
  assert.equal(await duplicate, undefined);
  assert.equal((await otherThread)?.threadId, 'other');
  assert.equal((await otherReply)?.replyTo, 'someone-else');
  assert.equal((await otherAccount)?.accountId, 'other-bot');
});
