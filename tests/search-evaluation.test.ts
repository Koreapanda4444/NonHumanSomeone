import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRetrieval } from '../scripts/evaluate-search.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MemoryIndex } from '../packages/core/src/embeddings.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C128 evaluation measures recall unrelated recall attribution privacy and latency on independent labeled cases', async () => {
  const store = new SqliteRepository(),
    room: Room = {
      id: 'r',
      name: 'synthetic',
      kind: 'personal',
      ownerId: 'u',
      platform: 'web',
      accountId: 'local',
      characterId: 'heesu',
      revision: 1,
      segment: 's',
      rating: 0,
      policyVersion: 1,
    };
  store.put('rooms', room);
  store.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const topics = ['포트폴리오', '합주', '보드게임', '달리기', '만화'];
  for (const [i, topic] of topics.entries()) {
    const record = {
      id: 'own' + i,
      ownerId: 'u',
      scopeId: scopeFor(room),
      characterId: 'heesu',
      rating: 0,
      expiresAt: 1000,
      status: 'approved',
      text: topic + ' 설정은 합성값 ' + i,
      sourceIds: ['s'],
      createdAt: 1,
      pinned: false,
      kind: 'fact',
      keywords: [topic],
    };
    store.put('memories', record);
    store.put('memories', {
      ...record,
      id: 'hidden' + i,
      ownerId: 'other',
      text: 'PRIVATE_CANARY ' + topic,
    });
  }
  try {
    const cases = topics
      .flatMap((topic, i) => [
        { id: 'plain' + i, q: topic + ' 설정', expectedIds: ['own' + i] },
        { id: 'particle' + i, q: topic + '에서의 항목', expectedIds: ['own' + i] },
      ])
      .concat(
        ['우주항법', '열역학', '수산물', '국제배송', '암석분류'].map((q, i) => ({
          id: 'unrelated' + i,
          q,
          expectedIds: [],
        })),
      );
    const result = await evaluateRetrieval(
      new MemoryIndex(store, undefined, { now: () => 100 }),
      { actorId: 'u', room, now: 100, cap: 0 },
      cases,
    );
    assert.equal(result.hitAt6, 1);
    assert.equal(result.falseRecall, 0);
    assert.equal(result.misattribution, 0);
    assert.equal(result.privacyIntrusions, 0);
    assert.ok(result.latencyMs.p95 >= 0);
  } finally {
    store.close();
  }
});
