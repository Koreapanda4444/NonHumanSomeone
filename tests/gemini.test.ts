import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiProvider } from '../packages/providers/src/gemini.js';
test('C11 Gemini preserves roles and context order and excludes thought parts', async () => {
  const p = new GeminiProvider('synthetic', 'test-model', async (url, init) => {
    assert.match(String(url), /test-model:generateContent$/);
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(
      body.contents.map((x: { role: string }) => x.role),
      ['user', 'model', 'user'],
    );
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'synthetic');
    assert.equal(new Headers(init?.headers).get('Authorization'), null);
    return Response.json({
      candidates: [
        {
          content: { parts: [{ text: 'hidden', thought: true }, { text: 'hello' }] },
          finishReason: 'MAX_TOKENS',
        },
      ],
    });
  });
  const r = await p.generate({
    system: 'rules',
    messages: [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ],
    maxTokens: 10,
  });
  assert.equal(r.text, 'hello');
  assert.ok(r.incomplete);
});
