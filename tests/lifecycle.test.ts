import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../apps/server/src/config.js';
import { Lifecycle } from '../apps/server/src/lifecycle.js';
test('C04 mock starts without secrets; invalid settings fail and partial adapters are isolated', () => {
  assert.equal(loadConfig({}).provider, 'mock');
  assert.throws(() => loadConfig({ PORT: 'bad' }));
  assert.throws(() => loadConfig({ TEXT_PROVIDER: 'openrouter', OPENAI_API_KEY: 'synthetic' }));
  assert.equal(loadConfig({ META_VERIFY_TOKEN: 'synthetic' }).instagram, false);
});
test('C04 shutdown aborts pending work and closes dependencies', async () => {
  const l = new Lifecycle();
  let closed = false;
  l.track(new Promise<void>((r) => l.abort.signal.addEventListener('abort', () => r())));
  l.onClose(() => {
    closed = true;
  });
  await l.stop();
  assert.ok(closed);
  assert.ok(l.abort.signal.aborted);
});
