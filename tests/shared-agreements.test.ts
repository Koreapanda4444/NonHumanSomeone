import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { SummaryService } from '../packages/core/src/summaries.js';
import { MemoryService } from '../packages/core/src/memory.js';
import type { Room } from '../packages/core/src/ports.js';
test('C115 proposed agreements changes cancellations and withdrawn approvals retain sources without becoming current facts', () => {
  const store = new SqliteRepository(),
    service = new SummaryService(store),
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
      policyVersion: 1,
      rating: 0,
    },
    ctx = { actorId: 'a', room, now: 100, cap: 0 as const };
  store.put('rooms', room);
  for (const id of ['a', 'b']) store.put('members', { id, roomId: 'r', userId: id });
  for (const [id, text] of [
    ['old', '토요일에 만날까?'],
    ['new', '일요일로 바꾸자'],
  ] as const)
    store.put('turns', {
      id,
      roomId: 'r',
      segment: 's',
      senderId: 'a',
      text,
      status: 'sent',
      expiresAt: 10000,
      rating: 0,
    });
  try {
    const s = service.propose(ctx, ['old'], { type: 'agreement' });
    service.approve(s.id, 'a', 100);
    assert.equal(new MemoryService(store).readable(ctx).length, 0);
    service.approve(s.id, 'b', 100);
    assert.equal(new MemoryService(store).readable(ctx).length, 1);
    const changed = service.propose(ctx, ['new'], { type: 'agreement', replaces: s.id });
    service.approve(changed.id, 'a', 100);
    service.approve(changed.id, 'b', 100);
    assert.equal(
      store.get<{ id: string; status: string }>('summaries', s.id)!.status,
      'superseded',
    );
    assert.equal(new MemoryService(store).readable(ctx)[0]!.id, changed.id);
    service.withdraw(changed.id, 'b', 100);
    assert.equal(new MemoryService(store).readable(ctx).length, 0);
    assert.equal(store.get<{ id: string; text: string }>('turns', 'new')!.text, '일요일로 바꾸자');
    service.withdraw(changed.id, 'a', 100, true);
    assert.equal(
      store.get<{ id: string; status: string }>('summaries', changed.id)!.status,
      'cancelled',
    );
    assert.throws(() => service.approve(changed.id, 'b', 100));
  } finally {
    store.close();
  }
});
