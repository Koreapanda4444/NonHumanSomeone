import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C110a temporary settings synchronization preserves local event ledgers and queue order without persisting private state', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  const engine = new Engine(
      store,
      {
        name: 'spy',
        generate: async (i) => {
          inputs.push(i);
          return { text: '완성된 답.', tokens: 1 };
        },
      },
      { now: () => 1000 },
    ),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'temp',
      eventId: 'one',
      occurredAt: 1000,
      direct: true,
      text: '완성해서 기뻐',
    }),
    room = engine.roomFor(e);
  store.put('rooms', { ...room, kind: 'temporary' });
  try {
    const original = await engine.receive(e),
      state = engine.readState(room.id);
    store.put('settings', { id: 'room-style:' + room.id, value: { speech: 'polite' } });
    await engine.receive({ ...e, eventId: 'regen', regeneratedFrom: original!.id });
    assert.deepEqual(engine.readState(room.id), state);
    assert.deepEqual(
      engine
        .turns(room.id)
        .filter((t) => t.role === 'user')
        .map((t) => t.sequence),
      [2, 4],
    );
    assert.match(inputs.at(-1)!.system, /Speech=polite/);
    assert.equal(store.list('turns').length, 0);
    assert.equal(store.list('interaction_states').length, 0);
    assert.equal(
      store.list('settings').some((r) => r.id.startsWith('state-event:')),
      false,
    );
    engine.clearTemporary('u');
    await engine.drain();
    assert.equal(engine.turns(room.id).length, 0);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
