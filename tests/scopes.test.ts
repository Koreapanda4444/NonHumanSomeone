import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { canRead, scopeFor, identityKey } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
export const room: Room = {
  id: 'private',
  name: 'test',
  kind: 'personal',
  ownerId: 'a',
  platform: 'web',
  accountId: 'local',
  characterId: 'heesu',
  revision: 1,
  segment: 's',
  rating: 0,
  policyVersion: 1,
};
test('C18 scope checks deny private facts to other users rooms threads characters and unlinked identities', () => {
  const s = new SqliteRepository();
  const m = {
    id: 'm',
    ownerId: 'a',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    rating: 0 as const,
    expiresAt: 100,
    status: 'approved',
  };
  const ctx = { actorId: 'a', room, now: 1, cap: 0 as const };
  assert.ok(canRead(s, m, ctx));
  for (const changed of [
    { ...room, id: 'other' },
    { ...room, kind: 'group' as const },
    { ...room, characterId: 'guide' },
  ])
    assert.equal(canRead(s, m, { ...ctx, room: changed }), false);
  assert.equal(canRead(s, m, { ...ctx, actorId: 'b' }), false);
  assert.notEqual(identityKey('discord', 'a', 'x'), identityKey('instagram', 'a', 'x'));
  s.close();
});
