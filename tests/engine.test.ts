import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
export function input(id = 'e', room = 'r', sender = 'u') {
  return incomingSchema.parse({
    platform: 'web',
    accountId: 'a',
    roomId: room,
    senderId: sender,
    eventId: id,
    occurredAt: 1,
    text: '안녕',
  });
}
test('C08 first mock input persists speaker and validated reply without a token', async () => {
  const s = new SqliteRepository();
  const p = new MockProvider();
  const e = new Engine(s, p, { now: () => 100 });
  const sent: string[] = [];
  const turn = await e.receive(input(), async (text) => {
    sent.push(text);
  });
  assert.equal(turn?.status, 'sent');
  assert.equal(sent.length, 1);
  assert.equal(p.calls, 1);
  assert.equal(s.list('turns').length, 2);
  s.close();
});
