import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
export function fixture() {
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
  const ctx = { actorId: 'u', room, now: 100, cap: 0 as const };
  s.put('rooms', room);
  s.put('turns', {
    id: 'source',
    roomId: 'r',
    segment: 's',
    status: 'sent',
    expiresAt: 9999999999,
    senderId: 'u',
    text: 'synthetic fact',
    role: 'user',
    sequence: 1,
  });
  return { s, room, ctx, service: new MemoryService(s) };
}
test('C20 unapproved inferences remain candidates and explicit facts retain source provenance', () => {
  const { s, ctx, service } = fixture();
  const m = service.propose(ctx, '게임 이름은 예제야', ['source']);
  assert.equal(service.readable(ctx).length, 0);
  assert.throws(() => service.approve('other', m.id));
  service.approve('u', m.id);
  assert.equal(service.readable(ctx).length, 1);
  assert.equal(s.list('memory_sources').length, 1);
  assert.equal(m.scopeId, scopeFor(ctx.room));
  assert.throws(() =>
    service.propose({ ...ctx, room: { ...ctx.room, kind: 'temporary' } }, 'fact', ['source'], true),
  );
  s.close();
});
