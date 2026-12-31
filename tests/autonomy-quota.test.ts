import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
const base = incomingSchema.parse({
  platform: 'discord',
  accountId: 'bot',
  guildId: 'g',
  roomId: 'g:c',
  senderId: 'u',
  eventId: 'seed',
  occurredAt: 1000,
  direct: false,
  text: '게임 질문',
});
test('C81 autonomous intervals and consecutive limits do not suppress direct requests or create bot-only chains', async () => {
  const store = new SqliteRepository();
  let now = 1000,
    calls = 0,
    sends = 0;
  const engine = new Engine(
      store,
      {
        name: 'spy',
        generate: async () => {
          calls++;
          return { text: 'reply.', tokens: 1 };
        },
      },
      { now: () => now },
      { autonomy: { evaluate: () => ({ action: 'reply', reasonCode: 'synthetic' }) } },
    ),
    room = engine.roomFor(base);
  new ParticipationModes(store).setRoom(room, 'AUTO');
  const ask = (id: string, mentioned = false) =>
    engine.receive({ ...base, eventId: id, occurredAt: now, mentioned }, async () => {
      sends++;
    });
  try {
    await ask('first');
    assert.equal(calls, 1);
    await ask('too-soon');
    assert.equal(calls, 1);
    now += 600000;
    await ask('consecutive');
    assert.equal(calls, 1);
    await ask('direct', true);
    assert.equal(calls, 2);
    await ask('after-direct');
    assert.equal(calls, 3);
    await engine.receive({ ...base, eventId: 'bot-only', bot: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(calls, 3);
    assert.equal(sends, 3);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C81 concurrent rooms reserve server capacity before generation while unrelated servers continue', async () => {
  const store = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    calls = 0;
  const gate = new Promise<void>((r) => {
      release = r;
    }),
    ready = new Promise<void>((r) => {
      entered = r;
    });
  const engine = new Engine(
    store,
    {
      name: 'held',
      generate: async () => {
        calls++;
        entered();
        await gate;
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => 1000 },
    { autonomy: { evaluate: () => ({ action: 'reply', reasonCode: 'synthetic' }) } },
  );
  const first = engine.roomFor(base),
    second = engine.roomFor({ ...base, roomId: 'g:second' }),
    other = engine.roomFor({ ...base, guildId: 'other', roomId: 'other:c' });
  for (const room of [first, second, other]) new ParticipationModes(store).setRoom(room, 'AUTO');
  engine.autonomyQuota.set(first, 'guild', { minIntervalMs: 0, guildHourly: 1 });
  try {
    const work = engine.receive(base);
    await ready;
    assert.equal(
      await engine.receive({ ...base, eventId: 'second', roomId: 'g:second' }),
      undefined,
    );
    assert.equal(calls, 1);
    release();
    await work;
    assert.equal(
      (await engine.receive({ ...base, eventId: 'other', guildId: 'other', roomId: 'other:c' }))
        ?.status,
      'sent',
    );
    assert.equal(calls, 2);
    assert.equal(
      (await engine.receive({ ...base, eventId: 'direct', roomId: 'g:second', mentioned: true }))
        ?.status,
      'sent',
    );
    assert.equal(calls, 3);
  } finally {
    release();
    await engine.shutdown();
    store.close();
  }
});
