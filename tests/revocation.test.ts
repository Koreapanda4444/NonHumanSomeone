import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { permissionChange } from '../packages/core/src/links.js';
test('C44 permission revocation during generation cancels the pending shared result', async () => {
  const s = new SqliteRepository();
  let entered!: () => void, finish!: () => void;
  const ready = new Promise<void>((r) => {
      entered = r;
    }),
    release = new Promise<void>((r) => {
      finish = r;
    });
  const engine = new Engine(s, {
    name: 'fake',
    generate: async () => {
      entered();
      await release;
      return { text: 'shared answer.', tokens: 1 };
    },
  });
  let sent = 0;
  const x = incomingSchema.parse({
    platform: 'web',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    eventId: 'e',
    occurredAt: 1,
    text: 'question',
  });
  const work = engine.receive(x, async () => {
    sent++;
  });
  await ready;
  permissionChange(s);
  finish();
  assert.equal((await work)?.status, 'cancelled');
  assert.equal(sent, 0);
  s.close();
});
