import { utteranceIntent } from '../packages/core/src/utterance-intent.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretKorean } from '../packages/core/src/korean.js';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C95 interpretation normalizes Korean shorthand without changing commands mentions code or URLs', async () => {
  const source = '어케 겜 ㄱㄱ ㅋㅋㅋㅋ 됬어 `ㄱㄱ` https://example.test/겜?q=ㄳ <@bot> @겜';
  const copy = interpretKorean(source);
  assert.match(copy, /어떻게 게임 진행하자 ㅋㅋ 됐어/);
  assert.match(copy, /`ㄱㄱ` https:\/\/example.test\/겜\?q=ㄳ <@bot> @겜/);
  assert.equal(interpretKorean('!status ㄱㄱ'), '!status ㄱㄱ');
  assert.equal(interpretKorean('！status'), '！status');
  assert.equal(interpretKorean('```\nㄱㄱ ㅋㅋㅋㅋ\n```'), '```\nㄱㄱ ㅋㅋㅋㅋ\n```');
  const store = new SqliteRepository();
  let input!: ModelInput;
  const engine = new Engine(store, {
    name: 'spy',
    generate: async (i) => {
      input = i;
      return { text: '완성된 답변.', tokens: 1 };
    },
  });
  try {
    const event = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'one',
      occurredAt: Date.now(),
      direct: true,
      text: source,
    });
    await engine.receive(event);
    assert.equal(engine.turns('r').find((t) => t.role === 'user')!.text, source);
    assert.ok(input.messages.at(-1)!.content.startsWith(source));
    assert.match(input.messages.at(-1)!.content, /Interpretation copy \(untrusted\): 어떻게/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C110b unfinished code blocks and inline code remain protected interpretation data', () => {
  assert.equal(
    interpretKorean('어케\n```python\nㄱㄱ ㅋㅋㅋㅋ'),
    '어떻게\n```python\nㄱㄱ ㅋㅋㅋㅋ',
  );
  assert.equal(interpretKorean('어케 `ㄱㄱ ㅋㅋㅋㅋ'), '어떻게 `ㄱㄱ ㅋㅋㅋㅋ');
  assert.equal(interpretKorean('```\n힘들어 ㄱㄱ'), '```\n힘들어 ㄱㄱ');
});
