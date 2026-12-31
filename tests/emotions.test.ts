import test from 'node:test';
import assert from 'node:assert/strict';
import { emotionSchema, emotionBaseline } from '../packages/core/src/emotions.js';
import { StateService, stateKey } from '../packages/core/src/state.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { heesu } from '../characters/heesu.js';
import type { Room } from '../packages/core/src/ports.js';
export const emotionRoom: Room = {
  id: 'r',
  name: 'synthetic',
  kind: 'group',
  ownerId: 'u',
  platform: 'web',
  accountId: 'local',
  characterId: 'heesu',
  revision: 1,
  segment: 's',
  rating: 0,
  policyVersion: 1,
};
test('C104 ten simultaneous emotion dimensions initialize old and new state within validated bounds', () => {
  const store = new SqliteRepository(),
    service = new StateService(store);
  try {
    const fresh = service.read(emotionRoom, heesu, 100);
    assert.equal(Object.keys(fresh.emotions).length, 10);
    assert.deepEqual(fresh.emotions, emotionBaseline());
    store.put('interaction_states', {
      id: stateKey(emotionRoom),
      calm: 70,
      energy: 30,
      focus: 40,
      updatedAt: 100,
    });
    const old = service.read(emotionRoom, heesu, 100);
    assert.equal(old.calm, 70);
    assert.equal(old.energy, 30);
    assert.deepEqual(old.emotions, emotionBaseline());
    for (const key of Object.keys(fresh.emotions))
      for (const value of [-1, 101, Infinity, NaN])
        assert.equal(emotionSchema.safeParse({ [key]: value }).success, false);
    assert.equal(emotionSchema.safeParse({ joy: 80, sadness: 30 }).success, true);
  } finally {
    store.close();
  }
});
