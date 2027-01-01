import test from 'node:test';
import assert from 'node:assert/strict';
import { OllamaProvider } from '../packages/providers/src/ollama.js';
import { ollamaConnectionSchema } from '../packages/core/src/local-models.js';
import { loadConfig } from '../apps/server/src/config.js';
import { createProvider } from '../packages/providers/src/index.js';
const input = {
  system: 'rules',
  messages: [{ role: 'user' as const, content: 'hello' }],
  maxTokens: 20,
};
test('C145 installed local models list select chat and abort use only local metadata and chat endpoints without downloads', async () => {
  const calls: string[] = [];
  const p = new OllamaProvider(
    ollamaConnectionSchema.parse({ model: 'synthetic:tiny' }),
    async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      if (path === '/api/tags')
        return Response.json({
          models: [
            { name: 'synthetic:tiny', size: 128 },
            { name: 'remote:cloud', size: 64 },
            { name: 'alias', size: 64, remote_host: 'https://cloud.example' },
          ],
        });
      const body = JSON.parse(String(init?.body));
      assert.equal(body.stream, false);
      assert.equal(body.messages[0].role, 'system');
      assert.equal(body.options.num_predict, 20);
      assert.equal(new Headers(init?.headers).has('Authorization'), false);
      return Response.json({
        model: 'synthetic:tiny',
        message: { content: '반가워.' },
        done: true,
        prompt_eval_count: 5,
        eval_count: 3,
      });
    },
  );
  assert.equal((await p.status()).inferenceTested, false);
  assert.equal((await p.models()).length, 1);
  assert.equal((await p.generate(input)).tokens, 8);
  assert.equal(
    calls.every((p) => ['/api/tags', '/api/chat'].includes(p)),
    true,
  );
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(p.generate({ ...input, signal: abort.signal }), { name: 'AbortError' });
  assert.equal(
    loadConfig({ TEXT_PROVIDER: 'ollama', OLLAMA_MODEL: 'synthetic:tiny' }).apiKey,
    undefined,
  );
  assert.equal(
    createProvider(loadConfig({ TEXT_PROVIDER: 'ollama', OLLAMA_MODEL: 'synthetic:tiny' })).name,
    'ollama',
  );
  assert.throws(() => ollamaConnectionSchema.parse({ endpoint: 'https://external.example' }));
  assert.throws(() => ollamaConnectionSchema.parse({ model: 'remote:cloud' }));
});
test('C145 unavailable or absent local models leave the rest of the runtime usable and do not trigger a pull', async () => {
  const offline = new OllamaProvider(ollamaConnectionSchema.parse({}), async () => {
    throw new TypeError('offline');
  });
  assert.equal((await offline.status()).available, false);
  let chat = 0;
  const absent = new OllamaProvider(
    ollamaConnectionSchema.parse({ model: 'missing' }),
    async (url) => {
      if (new URL(String(url)).pathname === '/api/chat') chat++;
      return Response.json({ models: [] });
    },
  );
  await assert.rejects(absent.generate(input), /model_unavailable/);
  assert.equal(chat, 0);
  const abort = new AbortController(),
    pending = new OllamaProvider(ollamaConnectionSchema.parse({}), async (_u, i) => {
      abort.abort();
      i?.signal?.throwIfAborted();
      return Response.json({ models: [] });
    });
  await assert.rejects(pending.generate({ ...input, signal: abort.signal }), {
    name: 'AbortError',
  });
});
