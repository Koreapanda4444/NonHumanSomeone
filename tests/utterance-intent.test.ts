import test from 'node:test';
import assert from 'node:assert/strict';
import { utteranceIntent } from '../packages/core/src/utterance-intent.js';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C96 Korean intent distinguishes serious questions jokes acknowledgements and endings in actual responses', async () => {
  for (const [text, intent] of [
    ['일상 얘기', 'chat'],
    ['농담이야 ㅋㅋ', 'joke'],
    ['왜 그래?', 'question'],
    ['오늘 많이 힘들어', 'serious'],
    ['ㄳ', 'acknowledgement'],
    ['ㅂㅂ', 'ending'],
    ['ㅎㅇ', 'greeting'],
  ])
    assert.equal(utteranceIntent(text!), intent);
  const store = new SqliteRepository();
  const inputs: ModelInput[] = [];
  const engine = new Engine(store, {
    name: 'spy',
    generate: async (i) => {
      inputs.push(i);
      return { text: '알겠어. 내일 뭐 할래?', tokens: 1 };
    },
  });
  try {
    const e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'one',
      occurredAt: Date.now(),
      direct: true,
      text: '오늘은 진지하게 힘든 얘기야',
    });
    await engine.receive(e);
    assert.match(inputs[0]!.system, /Suppress humor, teasing/);
    const end = await engine.receive({ ...e, eventId: 'two', text: '잘 가' });
    assert.equal(end!.text, '알겠어.');
    assert.doesNotMatch(end!.text, /[?？]/);
    assert.match(inputs.at(-1)!.system, /No follow-up question/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
