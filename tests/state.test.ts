import test from 'node:test';
import assert from 'node:assert/strict';
import { decay, StateService } from '../packages/core/src/state.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { heesu } from '../characters/heesu.js';
import type { Room } from '../packages/core/src/ports.js';
test('C24 temporary differences halve in one hour and per-event changes stay under ten', () => {
  const old = { id: 's', calm: 70, energy: 80, focus: 30, updatedAt: 0 };
  assert.deepEqual(decay(old, 3600000, { calm: 50, energy: 60, focus: 50 }), {
    id: 's',
    calm: 60,
    energy: 70,
    focus: 40,
    updatedAt: 3600000,
  });
  const s = new SqliteRepository();
  const room: Room = {
    id: 'r',
    name: 'x',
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
  const service = new StateService(s),
    next = service.delivered(room, heesu, 100, '완성해서 기뻐');
  assert.ok(next.energy - heesu.traits.energy <= 10);
  assert.equal(service.read({ ...room, characterId: 'other' }, heesu, 100).energy, 60);
  s.close();
});
