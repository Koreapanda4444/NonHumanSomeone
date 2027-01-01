import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { SummaryService } from '../packages/core/src/summaries.js';
import type { Room } from '../packages/core/src/ports.js';
test('C125 summary ranges preserve speakers reuse unchanged windows and replace only altered source windows', () => {
  const store = new SqliteRepository(),
    room: Room = {
      id: 'r',
      name: 'group',
      ownerId: 'a',
      kind: 'group',
      platform: 'web',
      accountId: 'local',
      characterId: 'heesu',
      revision: 1,
      segment: 's',
      rating: 0,
      policyVersion: 1,
    },
    ctx = { actorId: 'a', room, now: 100, cap: 0 as const },
    service = new SummaryService(store);
  store.put('rooms', room);
  for (const actor of ['a', 'b', 'c'])
    store.put('members', { id: actor, roomId: 'r', userId: actor });
  for (let i = 0; i < 40; i++)
    store.put('turns', {
      id: 'turn' + i,
      sourceEventId: 'event' + i,
      roomId: 'r',
      segment: 's',
      role: 'user',
      senderId: ['a', 'b', 'c'][i % 3],
      actorId: ['a', 'b', 'c'][i % 3],
      text: i === 0 ? 'OLD_CANARY' : '소스 ' + i,
      status: 'sent',
      sequence: i + 2,
      expiresAt: 10000,
      rating: 0,
    });
  try {
    const first = service.refresh(ctx);
    assert.equal(first.length, 2);
    assert.equal(first[0]!.sourceSpeakers!.length, 20);
    assert.equal(new Set(first[0]!.sourceSpeakers!.map((s) => s.actorId)).size, 3);
    assert.equal(service.refresh(ctx).length, 0);
    const source = store.get<{ id: string }>('turns', 'turn0')!;
    store.put('turns', { ...source, text: '정정한 사실' });
    const changed = service.refresh(ctx);
    assert.equal(changed.length, 1);
    assert.equal(changed[0]!.rangeKey, first[0]!.rangeKey);
    assert.doesNotMatch(changed[0]!.text, /OLD_CANARY/);
    assert.equal(
      store.get<{ id: string; status: string }>('summaries', first[1]!.id)!.status,
      'candidate',
    );
    assert.equal(
      store.get<{ id: string; status: string }>('summaries', first[0]!.id)!.status,
      'superseded',
    );
    assert.equal(changed[0]!.approvals.length, 0);
  } finally {
    store.close();
  }
});
