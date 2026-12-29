import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C17 revisions preserve same-character memory but switching identity opens an isolated segment', async () => {
  const s = new SqliteRepository();
  const seen: ModelInput[] = [];
  const e = new Engine(s, {
    name: 'fake',
    generate: async (x) => {
      seen.push(x);
      return { text: 'reply.', tokens: 1 };
    },
  });
  const x = incomingSchema.parse({
    eventId: 'one',
    platform: 'web',
    accountId: 'a',
    roomId: 'r',
    senderId: 'u',
    occurredAt: 1,
    text: 'old-secret',
  });
  await e.receive(x);
  const c = new CharacterCatalog(s);
  c.clone('heesu', 'guide');
  assert.equal(c.deactivate.bind(c, 'heesu') instanceof Function, true);
  assert.throws(() => c.deactivate('heesu'), /Replacement/);
  c.bind('r', 'guide');
  await e.receive({ ...x, eventId: 'two', text: 'new-question' });
  assert.doesNotMatch(JSON.stringify(seen[1]), /old-secret/);
  assert.equal(s.list('turns').length, 4);
  c.restore('heesu', 1);
  assert.equal(c.get('heesu').revision, 2);
  s.close();
});
