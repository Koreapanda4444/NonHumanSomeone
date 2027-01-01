import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MemoryIndex, embeddingConfigSchema } from '../packages/core/src/embeddings.js';
import { OllamaEmbeddings } from '../packages/providers/src/ollama-embeddings.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C123 local embeddings stay opt-in, scoped, versioned and discardable with strict Ollama HTTP contract', async () => {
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
  let calls = 0;
  const provider = new OllamaEmbeddings(
      { endpoint: 'http://127.0.0.1:11434', model: 'synthetic', version: 'v1' },
      async (url, init) => {
        calls++;
        assert.ok(String(url).endsWith('/api/embed'));
        assert.deepEqual(JSON.parse(String(init?.body)), {
          model: 'synthetic',
          input: ['내 게임'],
          truncate: false,
        });
        return Response.json({ embeddings: [[1, 0]] });
      },
    ),
    index = new MemoryIndex(store, provider, { now: () => 100 });
  store.put('rooms', room);
  store.put('members', { id: 'member', roomId: room.id, userId: 'u', role: 'owner' });
  store.put('memories', {
    id: 'own',
    ownerId: 'u',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    rating: 0,
    status: 'approved',
    expiresAt: 1000,
    text: '내 게임',
    sourceIds: ['s'],
    createdAt: 1,
    kind: 'fact',
    pinned: false,
    keywords: [],
  });
  store.put('memories', {
    ...store.get<{ id: string }>('memories', 'own')!,
    id: 'private-other',
    ownerId: 'b',
    text: 'PRIVATE_CANARY',
  });
  try {
    assert.equal((await index.reindex(ctx)).indexed, 0);
    assert.equal(calls, 0);
    store.put('settings', { id: 'local-embeddings', value: { enabled: true } });
    assert.equal((await index.reindex(ctx)).indexed, 1);
    assert.equal(calls, 1);
    assert.equal(index.status(ctx).indexed, 1);
    assert.equal(
      new MemoryIndex(store, {
        ...provider,
        name: 'ollama',
        model: 'synthetic',
        version: 'v2',
        embed: async () => [[1, 0]],
      }).match('own', '내 게임'),
      undefined,
    );
    assert.equal(index.match('own', '바뀐 내용'), undefined);
    index.clear(ctx);
    assert.equal(index.status(ctx).indexed, 0);
    assert.equal(
      embeddingConfigSchema.safeParse({ endpoint: 'https://external.test' }).success,
      false,
    );
  } finally {
    store.close();
  }
});
