import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { GovernedProvider } from '../packages/providers/src/governance.js';
import { ProviderError } from '../packages/providers/src/http.js';
const input = {
  system: 'rules',
  messages: [{ role: 'user' as const, content: 'hi' }],
  maxTokens: 10,
};
test('C13 transient retries and empty repair share a three-call ceiling', async () => {
  const s = new SqliteRepository();
  let calls = 0;
  const p = new GovernedProvider(
    {
      name: 'fake',
      generate: async () => {
        calls++;
        if (calls === 1) throw new ProviderError('transient');
        return { text: calls === 2 ? '' : 'complete.', tokens: 1 };
      },
    },
    s,
    10,
    { now: () => 100 },
    async () => {},
  );
  assert.equal((await p.generate(input)).text, 'complete.');
  assert.equal(calls, 3);
  assert.equal(s.list('usage').length, 3);
  s.close();
});
test('C13 billing stops immediately and concurrent work cannot exceed daily reservations', async () => {
  const s = new SqliteRepository();
  let calls = 0;
  const p = new GovernedProvider(
    {
      name: 'fake',
      generate: async () => {
        calls++;
        throw new ProviderError('billing', 402);
      },
    },
    s,
    2,
    { now: () => 100 },
    async () => {},
  );
  await assert.rejects(() => p.generate(input), /billing/);
  assert.equal(calls, 1);
  await Promise.allSettled([p.generate(input), p.generate(input)]);
  assert.equal(calls, 2);
  s.close();
});
