import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Outbox } from '../packages/core/src/outbox.js';
import {
  sendChunks,
  splitText,
  replyOrFallback,
} from '../packages/adapters/src/discord/delivery.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C37 Unicode chunks preserve text and deleted-reference fallback is narrowly scoped', async () => {
  const text = '가😀 '.repeat(1500),
    chunks = splitText(text);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every((c) => c.length <= 2000 && !/[\uD800-\uDBFF]$/.test(c)));
  assert.equal(
    await replyOrFallback(
      async () => {
        throw { code: 10008 };
      },
      async () => 'fallback',
    ),
    'fallback',
  );
  await assert.rejects(() =>
    replyOrFallback(
      async () => {
        throw { code: 50013 };
      },
      async () => 'must not send',
    ),
  );
});
test('C37 partial failure never resends successful or uncertain chunks', async () => {
  const s = new SqliteRepository(),
    o = new Outbox(s);
  const e = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'r',
    eventId: 'e',
    senderId: 'u',
    occurredAt: 1,
    text: 'x',
  });
  let count = 0;
  const input = {
    id: 'e',
    accountId: 'bot',
    senderId: 'u',
    channelId: 'r',
    bot: false,
    text: 'x',
    mentioned: true,
    send: async () => {
      count++;
      if (count === 2) throw Error('timeout');
      return 'remote';
    },
  };
  await assert.rejects(() => sendChunks(o, e, input, 'x'.repeat(4500)));
  await assert.rejects(() => sendChunks(o, e, input, 'x'.repeat(4500)));
  assert.equal(count, 2);
  s.close();
});
