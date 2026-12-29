import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../apps/server/src/config.js';
import { createProvider } from '../packages/providers/src/index.js';
test('C12 OpenRouter sends only its own credential to the fixed endpoint', async () => {
  const config = loadConfig({
    TEXT_PROVIDER: 'openrouter',
    OPENROUTER_API_KEY: 'synthetic-router',
    OPENROUTER_MODEL: 'test/model',
    OPENAI_API_KEY: 'synthetic-other',
  });
  const p = createProvider(config, async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-router');
    assert.doesNotMatch(String(init?.body), /synthetic-other/);
    return Response.json({ choices: [{ message: { content: 'hello' }, finish_reason: 'stop' }] });
  });
  assert.equal((await p.generate({ system: 'x', messages: [], maxTokens: 10 })).text, 'hello');
});
