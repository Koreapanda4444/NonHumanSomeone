import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { timeReference } from '../packages/core/src/time-context.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
import type { Turn } from '../packages/core/src/engine.js';
import type { Memory } from '../packages/core/src/memory.js';
test('C131 recording time never becomes event time and private other-room events cannot enter elapsed context', () => {
  const store = new SqliteRepository();
  const room = {
    id: 'r',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    kind: 'personal',
    segment: 's',
    ownerId: 'u',
  } as Room;
  const ctx = { actorId: 'u', room, now: 1000, cap: 0 as const };
  const t = {
    id: 't',
    roomId: 'r',
    segment: 's',
    role: 'user',
    actorId: 'u',
    status: 'sent',
    at: 100,
    expiresAt: 2000,
  } as Turn;
  const m = {
    id: 'm',
    ownerId: 'u',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    status: 'approved',
    rating: 0,
    expiresAt: 2000,
    createdAt: 900,
    sourceIds: ['t'],
  } as Memory;
  const parse = (memories: Memory[]) =>
    JSON.parse(
      timeReference(
        store,
        ctx,
        1000,
        [t, { ...t, id: 'other', roomId: 'private', at: 990 }, { ...t, id: 'future', at: 1100 }],
        memories,
      )
        .split(': ')
        .slice(1)
        .join(': '),
    );
  try {
    const result = parse([m, { ...m, id: 'hidden', scopeId: 'private', eventAt: 400 }]);
    assert.equal(result.lastConversation.elapsedMs, 900);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].elapsedMs, null);
    assert.equal(result.events[0].recordedAt, 900);
    assert.equal(parse([{ ...m, eventAt: 400 }]).events[0].elapsedMs, 600);
    assert.equal(parse([{ ...m, eventAt: 1200 }]).events[0].elapsedMs, null);
  } finally {
    store.close();
  }
});
