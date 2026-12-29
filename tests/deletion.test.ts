import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MemoryService } from '../packages/core/src/memory.js';
import type { Room } from '../packages/core/src/ports.js';
test('C23 correction removes original source and dependent summaries; deleting replacement prevents revival', () => {
  const s = new SqliteRepository();
  const room: Room = {
    id: 'r',
    name: 'test',
    kind: 'personal',
    ownerId: 'u',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  };
  s.put('rooms', room);
  s.put('turns', {
    id: 'source',
    roomId: 'r',
    segment: 's',
    status: 'sent',
    expiresAt: 1000,
    rating: 0,
    senderId: 'u',
    text: '게임 이름 A',
    role: 'user',
    sourceEventId: 'e',
    sequence: 1,
  });
  s.put('inbox', { id: 'e', event: { text: '게임 이름 A' } });
  const ctx = { actorId: 'u', room, now: 100, cap: 0 as const };
  const service = new MemoryService(s);
  const old = service.propose(ctx, '게임 이름 A', ['source'], true);
  s.put('summaries', { ...old, id: 'summary' });
  const next = service.correct(ctx, old.id, '게임 이름 B');
  assert.equal(service.search(ctx, '게임')[0]?.text, '게임 이름 B');
  assert.doesNotMatch(JSON.stringify(s.list('turns')), /게임 이름 A/);
  assert.doesNotMatch(JSON.stringify(s.list('inbox')), /게임 이름 A/);
  assert.equal(s.get<{ id: string; status: string }>('summaries', 'summary')?.status, 'deleted');
  service.delete({ ...ctx, room: s.get<Room>('rooms', 'r')! }, next.id);
  assert.equal(new MemoryService(s).search(ctx, '게임').length, 0);
  assert.ok(s.list('tombstones').length >= 3);
  s.close();
});
