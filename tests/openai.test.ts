import test from 'node:test';
import assert from 'node:assert/strict';
import { OpenAIProvider } from '../packages/providers/src/openai.js';
const input = {
  system: 'rules',
  messages: [{ role: 'user' as const, content: 'hi' }],
  maxTokens: 100,
};
test('C10 OpenAI Responses contract extracts only text and never stores remote conversation state', async () => {
  let body: Record<string, unknown> = {};
  const p = new OpenAIProvider('synthetic', 'test', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    body = JSON.parse(String(init?.body));
    return Response.json({
      output: [
        { type: 'reasoning' },
        { type: 'message', content: [{ type: 'output_text', text: '안녕' }] },
      ],
      usage: { total_tokens: 12 },
    });
  });
  assert.equal((await p.generate(input)).text, '안녕');
  assert.equal(body.store, false);
  assert.equal(body.previous_response_id, undefined);
});
test('C10 empty response cancellation and sanitized provider errors preserve contracts', async () => {
  assert.equal(
    (await new OpenAIProvider('synthetic', 'test', async () => Response.json({})).generate(input))
      .text,
    '',
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(() =>
    new OpenAIProvider('synthetic', 'test').generate({ ...input, signal: abort.signal }),
  );
  await assert.rejects(
    () =>
      new OpenAIProvider(
        'synthetic',
        'test',
        async () => new Response('private error', { status: 401 }),
      ).generate(input),
    /authentication/,
  );
});
