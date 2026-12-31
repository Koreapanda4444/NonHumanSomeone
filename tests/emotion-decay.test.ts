import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { StateService, stateKey } from '../packages/core/src/state.js';
import { emotionBaseline, decayEmotions } from '../packages/core/src/emotions.js';
import { heesu } from '../characters/heesu.js';
import type { Room } from '../packages/core/src/ports.js';
const room: Room = {
  id: 'r',
  name: 'x',
  ownerId: 'u',
  kind: 'personal',
  platform: 'web',
  accountId: 'local',
  characterId: 'heesu',
  revision: 1,
  segment: 's',
  rating: 0,
  policyVersion: 1,
};
test('C107 elapsed-time decay is read-only, stable across SQLite restart and backward clocks, and needs no idle job', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nhs-state-')),
    file = join(directory, 'state.db');
  let store = new SqliteRepository(file),
    service = new StateService(store);
  try {
    const first = service.event(room, heesu, 1000, '기쁘지만 힘들어', 'one'),
      baseline = emotionBaseline(),
      before = JSON.stringify(store.list('interaction_states'));
    const half = service.read(room, heesu, 3601000);
    for (const key of Object.keys(baseline) as (keyof typeof baseline)[])
      assert.ok(Math.abs(half.emotions[key] - (baseline[key] + first.emotions[key]) / 2) < 1e-9);
    assert.equal(JSON.stringify(store.list('interaction_states')), before);
    store.close();
    store = new SqliteRepository(file);
    service = new StateService(store);
    assert.deepEqual(service.read(room, heesu, 3601000), half);
    service.event(room, heesu, 500, '차분한 새 사건', 'two');
    assert.equal(
      store.get<{ id: string; updatedAt: number }>('interaction_states', stateKey(room))!.updatedAt,
      1000,
    );
    const back = service.read(room, heesu, 0);
    assert.ok(Object.values(back.emotions).every(Number.isFinite));
    const far = service.read(room, heesu, 1000 + 864000000);
    for (const key of Object.keys(baseline) as (keyof typeof baseline)[])
      assert.ok(Math.abs(far.emotions[key] - baseline[key]) < 1e-9);
    assert.throws(() => decayEmotions(baseline, 0, NaN), /clock/);
  } finally {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
