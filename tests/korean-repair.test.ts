import test from 'node:test';
import assert from 'node:assert/strict';
import { GovernedProvider, incomplete } from '../packages/providers/src/governance.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ProviderError } from '../packages/providers/src/http.js';
const input = {
  system: 'Korean',
  messages: [{ role: 'user' as const, content: '답해줘' }],
  maxTokens: 100,
};
test('C99 valid short expressions never repair while incomplete Korean and token interruption share bounded attempts', async () => {
  const store = new SqliteRepository();
  try {
    for (const text of [
      'ㅇㅇ',
      'ㅋㅋ',
      '응',
      '네',
      '좋아',
      '완성된 문장이야.',
      '```ts\nconst x=1;\n```',
    ]) {
      assert.equal(incomplete(text), false, text);
      let calls = 0;
      const p = new GovernedProvider(
        {
          name: 'valid-' + text,
          generate: async () => {
            calls++;
            return { text, tokens: 1 };
          },
        },
        store,
        100,
      );
      assert.equal((await p.generate(input)).text, text);
      assert.equal(calls, 1);
    }
    for (const text of ['', '나는', '학교에서', '게임을', '연락해서', '```ts\nconst x=']) {
      assert.equal(incomplete(text), true, text);
      let calls = 0;
      const p = new GovernedProvider(
        {
          name: 'repair-' + text,
          generate: async () => ({ text: ++calls === 1 ? text : '완성된 답이야.', tokens: 1 }),
        },
        store,
        100,
      );
      assert.equal((await p.generate(input)).text, '완성된 답이야.');
      assert.equal(calls, 2);
    }
    let calls = 0;
    const p = new GovernedProvider(
      {
        name: 'combined',
        generate: async () => {
          calls++;
          if (calls === 1) throw new ProviderError('transient');
          return { text: '중단', tokens: 1, incomplete: true };
        },
      },
      store,
      100,
      undefined,
      async () => {},
    );
    await assert.rejects(() => p.generate(input), /invalid_response/);
    assert.equal(calls, 3);
  } finally {
    store.close();
  }
});
