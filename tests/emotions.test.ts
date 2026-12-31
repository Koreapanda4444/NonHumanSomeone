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
test('C105 human events change mixed emotions once, topic events differ and inactivity never accumulates negativity', () => {
  const store = new SqliteRepository(),
    service = new StateService(store);
  try {
    const baseline = service.read(emotionRoom, heesu, 1000),
      first = service.event(emotionRoom, heesu, 1000, '완성해서 기쁘고 깜짝 놀랐어!', 'one');
    assert.ok(first.emotions.joy > baseline.emotions.joy);
    assert.ok(first.emotions.surprise > 0);
    assert.deepEqual(
      service.event(emotionRoom, heesu, 1000, '완성해서 기쁘고 깜짝 놀랐어!', 'one'),
      first,
    );
    const serious = service.event(emotionRoom, heesu, 1000, '오늘은 좀 힘들고 당황했어', 'two');
    assert.ok(serious.emotions.sadness > 0);
    assert.ok(serious.emotions.embarrassment > 0);
    assert.ok(serious.emotions.tension > first.emotions.tension);
    const shifted = service.event(emotionRoom, heesu, 1000, '다른 얘기 하자', 'three');
    assert.ok(shifted.emotions.interest > serious.emotions.interest);
    assert.ok(
      service.read(emotionRoom, heesu, 1000 + 86400000).emotions.sadness <=
        serious.emotions.sadness,
    );
    assert.equal(store.list('settings').filter((r) => r.id.startsWith('state-event:')).length, 3);
  } finally {
    store.close();
  }
});
test('C106 personality sensitivity changes the same event while per-axis and total movement stay bounded', async () => {
  const { dam } = await import('../characters/dam.js');
  const store = new SqliteRepository(),
    service = new StateService(store);
  try {
    const lively = service.event(
      emotionRoom,
      heesu,
      1000,
      '기쁘고 놀랐지만 힘들고 당황해서 피곤해. 기대도 되고 짜증나서 쉬려고',
      'one',
    );
    const reserved = service.event(
      { ...emotionRoom, characterId: 'dam' },
      dam,
      1000,
      '기쁘고 놀랐지만 힘들고 당황해서 피곤해. 기대도 되고 짜증나서 쉬려고',
      'one',
    );
    assert.notEqual(lively.emotions.sadness, reserved.emotions.sadness);
    assert.ok(lively.emotions.sadness > reserved.emotions.sadness);
    for (const state of [lively, reserved]) {
      let movement = 0;
      for (const key of Object.keys(state.emotions) as (keyof typeof state.emotions)[]) {
        const difference = Math.abs(state.emotions[key] - emotionBaseline()[key]);
        assert.ok(difference <= 10);
        assert.ok(state.emotions[key] >= 0 && state.emotions[key] <= 100);
        movement += difference;
      }
      assert.ok(movement <= 30.000001);
    }
  } finally {
    store.close();
  }
});
