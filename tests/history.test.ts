import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
import type { Room } from '../packages/core/src/ports.js';
test('C19 temporary turns and inbound payloads never enter persistent storage and clear on session end', async () => {
  const s = new SqliteRepository();
  const r: Room = {
    id: 'tmp',
    name: 'temporary',
    kind: 'temporary',
    ownerId: 'u',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  };
  s.put('rooms', r);
  s.put('members', { id: 'm', roomId: r.id, userId: 'u', role: 'owner' });
  const e = new Engine(s, new MockProvider());
  await e.receive(
    incomingSchema.parse({
      platform: 'web',
      eventId: 'e',
      accountId: 'a',
      roomId: 'tmp',
      senderId: 'u',
      occurredAt: 1,
      text: 'ephemeral-secret',
    }),
  );
  assert.equal(s.list('turns').length, 0);
  assert.equal(s.list('inbox').length, 0);
  assert.equal(e.turns('tmp').length, 2);
  e.clearTemporary('u');
  assert.equal(e.turns('tmp').length, 0);
  s.close();
});
test('C19 exact expiry boundary excludes old turns from the next provider input', async () => {
  const s = new SqliteRepository();
  let now = 100;
  const seen: string[] = [];
  const e = new Engine(
    s,
    {
      name: 'fake',
      generate: async (input) => {
        seen.push(JSON.stringify(input.messages));
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => now },
    { ttlDays: 1 },
  );
  const x = incomingSchema.parse({
    platform: 'web',
    eventId: 'e',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    occurredAt: 1,
    text: 'expired-secret',
  });
  await e.receive(x);
  now += 86400000;
  await e.receive({ ...x, eventId: 'f', text: 'next' });
  assert.doesNotMatch(seen[1]!, /expired-secret/);
  s.close();
});
