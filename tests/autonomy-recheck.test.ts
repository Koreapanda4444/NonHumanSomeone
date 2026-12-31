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
  eventId: 'first',
  occurredAt: 1000,
  direct: false,
  text: '게임 구조가 궁금해',
});
for (const phase of ['prepare', 'generate'] as const)
  test(`C83 stale auto replies are discarded after new human topics during ${phase}`, async () => {
    const store = new SqliteRepository();
    let release!: () => void,
      entered!: () => void,
      calls = 0;
    const sent: string[] = [];
    const gate = new Promise<void>((r) => (release = r)),
      ready = new Promise<void>((r) => (entered = r));
    const engine = new Engine(
      store,
      {
        name: 'held',
        generate: async () => {
          calls++;
          if (phase === 'generate') {
            entered();
            await gate;
          }
          return { text: '답변.', tokens: 1 };
        },
      },
      { now: () => 1000 },
      {
        autonomy: { evaluate: () => ({ action: 'reply', reasonCode: 'fixture' }) },
        prepare: async () => {
          if (phase === 'prepare') {
            entered();
            await gate;
          }
          return { text: '', media: [] };
        },
      },
    );
    const room = engine.roomFor(base);
    new ParticipationModes(store).setRoom(room, 'AUTO');
    try {
      const pending = engine.receive(base, async (_, turn) => {
        sent.push(turn!.sourceEventId);
      });
      await ready;
      const next = engine.receive({
        ...base,
        eventId: 'new-topic',
        senderId: 'b',
        text: '다른 얘기 내일 학교 행사',
        otherTarget: true,
      });
      release();
      assert.equal((await pending)?.status, 'cancelled');
      await next;
      assert.equal(sent.length, 0);
      assert.equal(calls, phase === 'prepare' ? 0 : 1);
    } finally {
      release();
      await engine.shutdown();
      store.close();
    }
  });
test('C83 an in-flight direct response is cancelled on membership revocation', async () => {
  const store = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    sends = 0;
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r));
  const engine = new Engine(
    store,
    {
      name: 'held',
      generate: async () => {
        entered();
        await gate;
        return { text: '직접 응답.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const room = engine.roomFor(base);
  try {
    const pending = engine.receive({ ...base, mentioned: true }, async () => {
      sends++;
    });
    await ready;
    for (const m of store.list<{ id: string; roomId: string }>('members'))
      if (m.roomId === room.id) store.remove('members', m.id);
    release();
    assert.equal((await pending)?.status, 'cancelled');
    assert.equal(sends, 0);
  } finally {
    release();
    await engine.shutdown();
    store.close();
  }
});
