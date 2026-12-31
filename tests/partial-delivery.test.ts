import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
const output = [
  '게임 첫 설명 ' + '가'.repeat(70) + '.',
  '게임 두 설명 ' + '나'.repeat(70) + '.',
  '게임 끝 설명 ' + '다'.repeat(70) + '.',
].join('\n\n');
for (const [nextText, expected] of [
  ['다른 얘기 내일 학교 행사', 1],
  ['그 설명을 이어줘', 3],
] as const)
  test(
    'C103 new input ' +
      (expected === 1 ? 'cancels unrelated' : 'continues relevant') +
      ' unsent pieces without replaying acknowledged work',
    async () => {
      const store = new SqliteRepository();
      let calls = 0,
        pending: Promise<unknown> | undefined;
      const engine = new Engine(store, {
          name: 'spy',
          generate: async () => {
            calls++;
            return { text: output, tokens: 1 };
          },
        }),
        e = incomingSchema.parse({
          platform: 'web',
          accountId: 'local',
          senderId: 'u',
          roomId: 'r',
          eventId: 'first',
          occurredAt: Date.now(),
          direct: true,
          text: '게임 설명해줘',
        }),
        r = engine.roomFor(e);
      store.put('settings', {
        id: 'message-composition:' + r.id,
        value: { frequency: 100, maxPieces: 3, gapMs: 100, immediate: false },
      });
      let oldParts = 0;
      const off = engine.progress.subscribe((p) => {
        if (p.turnId.includes('first') && p.status === 'delivering') {
          oldParts++;
          if (oldParts === 1) pending = engine.receive({ ...e, eventId: 'next', text: nextText });
        }
      });
      try {
        const turn = await engine.receive(e);
        await pending;
        assert.equal(oldParts, expected);
        assert.equal(turn!.status, expected === 1 ? 'cancelled' : 'sent');
        if (expected === 1) assert.equal(turn!.pieces!.length, 1);
        const before = calls;
        await engine.receive(e);
        assert.equal(calls, before);
        assert.equal(
          store
            .list<{ id: string; status: string }>('outbox')
            .filter(
              (r) => r.id.includes('first') && r.id.includes('webpiece') && r.status === 'sent',
            ).length,
          expected,
        );
      } finally {
        off();
        await engine.shutdown();
        store.close();
      }
    },
  );
test('C103 web and native platform inputs for the same external room share one queue and sequence', async () => {
  const store = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    calls = 0;
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r));
  const engine = new Engine(store, {
      name: 'held',
      generate: async () => {
        calls++;
        if (calls === 1) {
          entered();
          await gate;
        }
        return { text: '완성된 답.', tokens: 1 };
      },
    }),
    e = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      senderId: 'u',
      guildId: 'g',
      roomId: 'g:c',
      eventId: 'native',
      occurredAt: Date.now(),
      direct: false,
      mentioned: true,
      text: '첫 질문',
    }),
    room = engine.roomFor(e);
  store.put('members', { id: 'web', roomId: room.id, userId: 'web-user', role: 'member' });
  try {
    const first = engine.receive(e);
    await ready;
    const second = engine.receive({
      ...e,
      platform: 'web',
      roomId: room.id,
      eventId: 'web',
      senderId: 'web-user',
      direct: true,
      text: '둘째 질문',
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls, 1);
    release();
    await Promise.all([first, second]);
    assert.equal(calls, 2);
    assert.deepEqual(
      engine
        .turns(room.id)
        .filter((t) => t.role === 'user')
        .map((t) => t.sequence)
        .sort((a, b) => a - b),
      [2, 4],
    );
  } finally {
    release();
    await engine.shutdown();
    store.close();
  }
});
