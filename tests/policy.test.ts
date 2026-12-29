import test from 'node:test';
import assert from 'node:assert/strict';
import { ceiling, permitted } from '../packages/core/src/policy.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C16 missing unknown and reserved classifications default to all ages', () => {
  assert.equal(ceiling(17, 15, 12), 12);
  assert.equal(ceiling(17, undefined), 0);
  assert.equal(ceiling(19), 0);
  assert.equal(permitted('공포 이야기', 0), false);
  assert.equal(permitted('심리 스릴러', 17), true);
});
test('C16 input and output gates stop delivery and unapproved model text never reaches history', async () => {
  const s = new SqliteRepository();
  let calls = 0,
    sends = 0;
  const e = new Engine(s, {
    name: 'fake',
    generate: async () => {
      calls++;
      return { text: '잔혹한 살인 사건', tokens: 1 };
    },
  });
  const x = incomingSchema.parse({
    eventId: 'e',
    platform: 'web',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    occurredAt: 1,
    text: '안녕',
  });
  assert.equal(
    (
      await e.receive(x, async () => {
        sends++;
      })
    )?.reasonCode,
    'rating_output',
  );
  assert.equal(
    (await e.receive({ ...x, eventId: 'f', text: '공포 이야기' }))?.reasonCode,
    'rating_input',
  );
  assert.equal(calls, 1);
  assert.equal(sends, 0);
  s.close();
});
