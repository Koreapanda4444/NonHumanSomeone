import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { suppressRepetition } from '../packages/core/src/repetition.js';
test('C98 repeated filler openings laughter and optional questions decrease without extra generation calls', async () => {
  const original = '그러게. 게임이 좋네. 넌 어때? ㅋㅋ',
    store = new SqliteRepository();
  let calls = 0;
  const engine = new Engine(store, {
    name: 'repetitive',
    generate: async (i) => {
      calls++;
      assert.match(i.system, /habitual/);
      return { text: original, tokens: 1 };
    },
  });
  try {
    const replies: string[] = [];
    for (let i = 0; i < 4; i++) {
      const turn = await engine.receive(
        incomingSchema.parse({
          platform: 'web',
          accountId: 'local',
          senderId: 'u',
          roomId: 'r',
          eventId: String(i),
          occurredAt: Date.now(),
          direct: true,
          text: '게임 이야기를 이어가자',
        }),
      );
      replies.push(turn!.text);
    }
    assert.equal(calls, 4);
    assert.ok(replies.filter((t) => t.includes('넌 어때?')).length < 4);
    assert.ok(replies.filter((t) => t.startsWith('그러게')).length < 4);
    assert.ok(replies.filter((t) => t.includes('ㅋㅋ')).length < 4);
    assert.ok(replies.every((t) => t.includes('게임이 좋네.')));
    const code = '```\n그러게. 넌 어때?\n```';
    assert.equal(suppressRepetition(code, [original, original]), code);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
