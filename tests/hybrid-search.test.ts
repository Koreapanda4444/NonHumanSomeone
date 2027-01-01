import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MemoryIndex } from '../packages/core/src/embeddings.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C124 hybrid search authorizes before vector reads and refuses irrelevant or revoked semantic results', async () => {
  const store = new SqliteRepository(),
    room: Room = {
      id: 'r',
      name: 'x',
      kind: 'personal',
      ownerId: 'u',
      platform: 'web',
      accountId: 'local',
      characterId: 'heesu',
      revision: 1,
      segment: 's',
      rating: 0,
      policyVersion: 1,
    },
    ctx = { actorId: 'u', room, now: 100, cap: 0 as const };
  store.put('rooms', room);
  store.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  store.put('settings', { id: 'local-embeddings', value: { enabled: true } });
  const base = {
    ownerId: 'u',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    rating: 0,
    status: 'approved',
    expiresAt: 1000,
    text: '반려동물은 고양이',
    sourceIds: ['s'],
    createdAt: 1,
    kind: 'fact',
    pinned: false,
    keywords: [],
  };
  store.put('memories', { id: 'own', ...base });
  store.put('memories', { id: 'hidden', ...base, ownerId: 'b', text: 'PRIVATE_CANARY' });
  let query = 'related';
  const index = new MemoryIndex(
    store,
    {
      name: 'fake',
      model: 'm',
      version: '1',
      embed: async (texts) =>
        texts[0] === base.text ? [[1, 0]] : query === 'related' ? [[1, 0]] : [[0, 1]],
    },
    { now: () => 100 },
  );
  try {
    await index.reindex(ctx);
    const originalGet = store.get.bind(store);
    store.get = ((table, id) => {
      assert.notEqual(id, 'memory-vector:hidden');
      return originalGet(table, id);
    }) as typeof store.get;
    assert.equal((await index.search(ctx, '애완동물'))[0]?.id, 'own');
    query = 'unrelated';
    assert.deepEqual(await index.search(ctx, '우주 연료'), []);
    store.remove('members', 'm');
    assert.deepEqual(await index.search(ctx, '고양이'), []);
  } finally {
    store.close();
  }
});
