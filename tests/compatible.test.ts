import test from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleProvider } from '../packages/providers/src/compatible.js';
import { compatibleConnectionSchema } from '../packages/core/src/compatible-models.js';
import { loadConfig } from '../apps/server/src/config.js';
import { createProvider } from '../packages/providers/src/index.js';
const input = {
    system: 'rules',
    messages: [{ role: 'user' as const, content: 'hello', senderId: 'private-actor' }],
    maxTokens: 20,
  },
  config = compatibleConnectionSchema.parse({
    endpoint: 'https://model.example/v1',
    model: 'owner-model',
  });
function streamResponse(parts: string[]) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const p of parts) c.enqueue(encoder.encode(p));
        c.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
}
test('C146 compatible requests use only independent endpoint key and normal Chat Completions settings', async () => {
  const p = new CompatibleProvider(config, 'synthetic-independent', async (url, init) => {
    assert.equal(String(url), 'https://model.example/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-independent');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'owner-model');
    assert.equal(body.messages[1].senderId, undefined);
    assert.equal(body.stream, false);
    return Response.json({
      choices: [{ message: { content: '반가워.' }, finish_reason: 'stop' }],
      usage: { total_tokens: 7 },
    });
  });
  assert.equal((await p.generate(input)).tokens, 7);
  assert.throws(() => compatibleConnectionSchema.parse({ ...config, apiKey: 'secret' }));
  const env = loadConfig({
    TEXT_PROVIDER: 'openai-compatible',
    COMPATIBLE_ENDPOINT: config.endpoint,
    COMPATIBLE_MODEL: 'owner-model',
    OPENAI_API_KEY: 'synthetic-must-not-be-shared',
  });
  assert.equal(env.apiKey, undefined);
  assert.equal(createProvider(env).name, 'openai-compatible');
  await assert.rejects(
    p.generate({ ...input, media: [{ mime: 'image/png', data: 'AA==' }] }),
    /unsupported_vision/,
  );
});
test('C146 actual SSE deltas survive arbitrary chunk boundaries and require a finished stream', async () => {
  const events =
    'data: ' +
    JSON.stringify({ choices: [{ index: 0, delta: { content: '반가' }, finish_reason: null }] }) +
    '\r\n\r\ndata: ' +
    JSON.stringify({ choices: [{ index: 0, delta: { content: '워.' }, finish_reason: 'stop' }] }) +
    '\n\ndata: ' +
    JSON.stringify({ choices: [], usage: { total_tokens: 9 } }) +
    '\n\ndata: [DONE]\n\n';
  const p = new CompatibleProvider({ ...config, stream: true }, undefined, async (_u, i) => {
    assert.equal(JSON.parse(String(i?.body)).stream_options.include_usage, true);
    return streamResponse([events.slice(0, 17), events.slice(17, 61), events.slice(61)]);
  });
  const iterator = p.stream(input),
    deltas: string[] = [];
  let last = await iterator.next();
  while (!last.done) {
    deltas.push(last.value.text);
    last = await iterator.next();
  }
  assert.deepEqual(deltas, ['반가', '워.']);
  assert.equal(last.value.tokens, 9);
  assert.equal(last.value.streamed, true);
  assert.equal((await p.generate(input)).text, '반가워.');
  const broken = new CompatibleProvider({ ...config, stream: true }, undefined, async () =>
    streamResponse(['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n']),
  );
  await assert.rejects(
    broken.generate(input),
    (e) => e instanceof Error && 'outputStarted' in e && e.outputStarted === true,
  );
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(p.generate({ ...input, signal: aborted.signal }), { name: 'AbortError' });
});
