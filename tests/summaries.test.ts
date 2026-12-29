import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { SummaryService } from '../packages/core/src/summaries.js';
import { MemoryService } from '../packages/core/src/memory.js';
import type { Room } from '../packages/core/src/ports.js';
test('C22 joint episode remains a candidate until every participant confirms', () => {
  const s = new SqliteRepository();
  const room: Room = {
    id: 'r',
    name: 'group',
    kind: 'group',
    ownerId: 'a',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  };
  const ctx = { actorId: 'a', room, now: 100, cap: 0 as const };
  for (const u of ['a', 'b']) s.put('members', { id: u, roomId: 'r', userId: u });
  s.put('turns', {
    id: 'source',
    roomId: 'r',
    segment: 's',
    status: 'sent',
    expiresAt: 1000,
    rating: 0,
    senderId: 'a',
    text: 'Possible date, not agreed.',
  });
  const service = new SummaryService(s);
  const summary = service.propose(ctx, ['source']);
  assert.equal(service.approve(summary.id, 'a').status, 'candidate');
  assert.equal(new MemoryService(s).readable(ctx).length, 0);
  assert.equal(service.approve(summary.id, 'b').status, 'approved');
  assert.equal(new MemoryService(s).readable(ctx).length, 1);
  s.close();
});
