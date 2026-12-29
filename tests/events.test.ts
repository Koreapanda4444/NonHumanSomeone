import test from 'node:test';
import assert from 'node:assert/strict';
import { incomingSchema, eventKey, roomKey } from '../packages/core/src/types.js';
import { normalize } from '../packages/adapters/src/normalize.js';
test('C05 three platform events share validated contracts and receiving accounts stay distinct', () => {
  const base = incomingSchema.parse({
    eventId: 'e',
    platform: 'web',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    occurredAt: 1,
    text: 'hi',
  });
  for (const p of ['web', 'discord', 'instagram'] as const)
    assert.equal(normalize(p, base).platform, p);
  assert.notEqual(eventKey(base), eventKey({ ...base, accountId: 'b' }));
  assert.notEqual(roomKey(base), roomKey({ ...base, threadId: 't' }));
  assert.throws(() => incomingSchema.parse({ ...base, eventId: '' }));
});
