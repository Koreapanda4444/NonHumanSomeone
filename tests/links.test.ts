import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Links } from '../packages/core/src/links.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { canRead, scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C31 DM proof then web confirmation links identities without sharing and revocation denies immediately', () => {
  const s = new SqliteRepository(),
    service = new Links(s);
  const { link, code } = service.issue('u', 'discord', 100);
  const e = incomingSchema.parse({
    platform: 'discord',
    eventId: 'e',
    accountId: 'bot',
    roomId: 'dm',
    senderId: 'external',
    occurredAt: 1,
    text: '!link ' + code,
  });
  service.verify(code, e, 101);
  assert.throws(() => service.verify(code, e, 102));
  const confirmed = service.confirm('u', link.id, 103);
  const web: Room = {
    id: 'web',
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
  };
  const m = {
    id: 'memory',
    ownerId: 'u',
    scopeId: scopeFor(web),
    characterId: 'heesu',
    rating: 0 as const,
    expiresAt: 1000,
    status: 'approved',
  };
  s.put('memories', m);
  const ctx = {
    actorId: 'u',
    room: { ...web, id: 'dm', platform: 'discord' as const, accountId: 'bot' },
    now: 104,
    cap: 0 as const,
    identityId: confirmed.identityId,
  };
  assert.equal(canRead(s, m, ctx), false);
  service.grant('u', 'memory', confirmed.identityId!);
  assert.ok(canRead(s, m, ctx));
  service.unlink('u', link.id);
  assert.equal(canRead(s, m, ctx), false);
  s.close();
});
