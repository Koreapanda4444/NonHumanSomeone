import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import { StateService } from '../packages/core/src/state.js';
import { heesu } from '../characters/heesu.js';
import type { Room } from '../packages/core/src/ports.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
const room: Room = {
  id: 'r',
  name: 'synthetic',
  ownerId: 'u',
  kind: 'group',
  platform: 'web',
  accountId: 'local',
  characterId: 'heesu',
  revision: 1,
  segment: 's',
  rating: 0,
  policyVersion: 1,
};
const sequence = [
  ['joy', '완성해서 기뻐'],
  ['sad', '오늘은 좀 힘들고 피곤해'],
  ['topic', '다른 얘기 하자'],
] as const;
test('C110 fixed event permutations and times preserve bounds, idempotence and expected temporal differences', (t) => {
  const run = (order: readonly number[], elapsed: number) => {
    const store = new SqliteRepository(),
      state = new StateService(store);
    try {
      for (const [index, position] of order.entries()) {
        const [id, text] = sequence[position]!;
        state.event(room, heesu, 1000 + index * elapsed, text, id);
      }
      const result = state.read(room, heesu, 1000 + 2 * elapsed);
      assert.ok(Object.values(result.emotions).every((n) => n >= 0 && n <= 100));
      const before = JSON.stringify(store.list('interaction_states'));
      for (const position of order) {
        const [id, text] = sequence[position]!;
        state.event(room, heesu, 1000 + 2 * elapsed, text, id);
      }
      assert.equal(JSON.stringify(store.list('interaction_states')), before);
      return result.emotions;
    } finally {
      store.close();
    }
  };
  const forward = run([0, 1, 2], 0),
    reverse = run([2, 1, 0], 0);
  assert.deepEqual(forward, reverse);
  const timed = run([0, 1, 2], 3600000);
  assert.ok(timed.joy < forward.joy);
  assert.ok(timed.sadness < forward.sadness);
  t.diagnostic(
    JSON.stringify({
      events: 3,
      orders: 2,
      temporalSchedules: 2,
      duplicateTransitions: 0,
      forward,
      timed,
    }),
  );
});
test('C110 cancellation regeneration chain and SQLite restart apply one human event and pass that state to the actual model', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nhs-emotion-replay-')),
    file = join(directory, 'state.db');
  let store = new SqliteRepository(file),
    now = 1000,
    calls = 0,
    release!: () => void,
    entered!: () => void;
  const inputs: ModelInput[] = [];
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r)),
    provider = {
      name: 'spy',
      generate: async (input: ModelInput) => {
        inputs.push(input);
        calls++;
        if (calls === 1) {
          entered();
          await gate;
        }
        return { text: '완성된 답변.', tokens: 1 };
      },
    };
  let engine = new Engine(store, provider, { now: () => now });
  const event = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    senderId: 'u',
    roomId: 'r',
    eventId: 'first',
    occurredAt: 1000,
    direct: true,
    text: '완성해서 기뻐',
  });
  try {
    const pending = engine.receive(event);
    await ready;
    const applied = engine.readState('r');
    engine.cancel(JSON.stringify(['web', 'local', 'first']) + ':assistant', 'u');
    release();
    const cancelled = await pending;
    assert.equal(cancelled!.status, 'cancelled');
    assert.deepEqual(engine.readState('r'), applied);
    const regenerated = await engine.receive({
      ...event,
      eventId: 'regen',
      regeneratedFrom: cancelled!.id,
    });
    assert.deepEqual(engine.readState('r'), applied);
    await engine.shutdown();
    store.close();
    store = new SqliteRepository(file);
    engine = new Engine(store, provider, { now: () => now });
    assert.equal(await engine.receive(event), undefined);
    await engine.receive({ ...event, eventId: 'regen-chain', regeneratedFrom: regenerated!.id });
    assert.deepEqual(engine.readState('r'), applied);
    assert.equal(store.list('settings').filter((r) => r.id.startsWith('state-event:')).length, 1);
    for (const input of inputs) {
      const state = JSON.parse(
        input.system.match(/Temporary fictional state: (.*)\nEmotion expression guide:/)![1]!,
      );
      assert.deepEqual(state.emotions, applied.emotions);
    }
    now += 3600000;
    await engine.receive({
      ...event,
      eventId: 'new',
      text: '오늘은 좀 힘들고 피곤해',
      occurredAt: now,
    });
    const next = engine.readState('r');
    assert.ok(Math.abs(next.emotions.joy - 22.199375) < 1e-8);
    assert.ok(Math.abs(next.emotions.sadness - 4.675) < 1e-8);
    assert.equal(store.list('settings').filter((r) => r.id.startsWith('state-event:')).length, 2);
    t.diagnostic(
      JSON.stringify({
        modelCalls: calls,
        logicalHumanEvents: 2,
        cancelledResponses: 1,
        regenerations: 2,
        restarts: 1,
        duplicateTransitions: 0,
      }),
    );
  } finally {
    release();
    await engine.shutdown();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
test('C110 stopping a room during generation cancels delivery and a later regeneration does not repeat its state event', async () => {
  const store = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    calls = 0,
    sends = 0;
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r));
  const engine = new Engine(
      store,
      {
        name: 'held',
        generate: async () => {
          calls++;
          if (calls === 1) {
            entered();
            await gate;
          }
          return { text: '완성된 답변.', tokens: 1 };
        },
      },
      { now: () => 1000 },
    ),
    e = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      senderId: 'u',
      guildId: 'g',
      roomId: 'g:c',
      eventId: 'one',
      occurredAt: 1000,
      direct: false,
      mentioned: true,
      text: '기대되고 신나',
    }),
    r = engine.roomFor(e),
    modes = new ParticipationModes(store);
  try {
    const work = engine.receive(e, async () => {
      sends++;
    });
    await ready;
    const state = engine.readState(r.id);
    modes.setRoom(r, 'OFF');
    release();
    const stopped = await work;
    assert.equal(stopped!.status, 'cancelled');
    assert.equal(sends, 0);
    assert.equal(await engine.receive({ ...e, eventId: 'off' }), undefined);
    modes.setRoom(store.get<Room>('rooms', r.id)!, 'MENTION');
    await engine.receive({ ...e, eventId: 'retry', regeneratedFrom: stopped!.id });
    assert.deepEqual(engine.readState(r.id), state);
    assert.equal(store.list('settings').filter((r) => r.id.startsWith('state-event:')).length, 1);
  } finally {
    release();
    await engine.shutdown();
    store.close();
  }
});
