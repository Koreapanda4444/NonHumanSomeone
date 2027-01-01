import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import {
  UsageLedger,
  tokenUsage,
  usageTotals,
  type UsageRecord,
} from '../packages/core/src/usage.js';
import { GovernedProvider } from '../packages/providers/src/governance.js';
import { ImageController } from '../packages/core/src/images.js';
import { OllamaEmbeddings } from '../packages/providers/src/ollama-embeddings.js';
import type { Room } from '../packages/core/src/ports.js';
const input = {
  purpose: 'text' as const,
  context: { actorId: 'u', roomId: 'r', characterId: 'heesu', requestId: 'request-one' },
  system: 'PRIVATE_BODY_CANARY',
  messages: [{ role: 'user' as const, content: 'PRIVATE_BODY_CANARY' }],
  maxTokens: 20,
};
test('C148 missing usage differs from reported zero and failed repairs preserve billed observations without bodies', async () => {
  const s = new SqliteRepository();
  let at = 100;
  const ledger = new UsageLedger(s, () => at);
  try {
    const missing = ledger.reserve({
      provider: 'test',
      model: 'a',
      task: 'summary',
      context: input.context,
    });
    ledger.finish(missing.id, 'failed', 'transient');
    const zero = ledger.reserve(
      { provider: 'test', model: 'b', task: 'text' },
      tokenUsage(0, 0, 0),
    );
    ledger.finish(zero.id, 'success');
    assert.equal(s.get<UsageRecord>('usage', missing.id)?.totalTokens, null);
    assert.equal(s.get<UsageRecord>('usage', zero.id)?.totalTokens, 0);
    assert.equal(usageTotals(s.list('usage')).unknownCalls, 1);
    let calls = 0;
    const p = new GovernedProvider(
      {
        name: 'test',
        modelId: 'b',
        generate: async () => {
          calls++;
          at++;
          return { text: '', tokens: 5, usage: tokenUsage(3, 2, 5) };
        },
      },
      s,
      20,
      { now: () => at },
      async () => {},
    );
    await assert.rejects(p.generate(input), /invalid_response/);
    const attempts = s
      .list<UsageRecord>('usage')
      .filter((u) => u.requestId === 'request-one' && u.task === 'text');
    assert.equal(attempts.length, 2);
    assert.equal(
      attempts.every((u) => u.totalTokens === 5),
      true,
    );
    assert.equal(attempts.at(-1)?.status, 'failed');
    assert.equal(JSON.stringify(s.list('usage')).includes('PRIVATE_BODY_CANARY'), false);
  } finally {
    s.close();
  }
});
test('C148 cancellation preserves observed token/image consumption and records the actual model actor and task', async () => {
  const s = new SqliteRepository(),
    abort = new AbortController();
  try {
    const p = new GovernedProvider(
      {
        name: 'test',
        modelId: 'selected-model',
        generate: async () => {
          abort.abort();
          return { text: 'complete.', tokens: 8, usage: tokenUsage(5, 3, 8) };
        },
      },
      s,
    );
    await assert.rejects(p.generate({ ...input, signal: abort.signal }), { name: 'AbortError' });
    const text = s.list<UsageRecord>('usage')[0]!;
    assert.equal(text.status, 'cancelled');
    assert.equal(text.totalTokens, 8);
    assert.equal(text.actorId, 'u');
    assert.equal(text.model, 'selected-model');
    s.put('settings', { id: 'images-enabled', value: true });
    const imageAbort = new AbortController(),
      c = new ImageController(
        s,
        {
          name: 'test',
          model: 'image-model',
          generate: async () => {
            imageAbort.abort();
            return { bytes: new Uint8Array([1]), mime: 'image/png' };
          },
        },
        async () => 'must-not-save',
      );
    await c.handle({
      actorId: 'u',
      room: { id: 'r', characterId: 'heesu', kind: 'personal' } as Room,
      text: '그림 만들어줘',
      cap: 0,
      platform: 'web',
      deliverySupported: true,
      signal: imageAbort.signal,
      job: { requestId: 'image-request' },
    });
    const image = s.list<UsageRecord>('usage').find((u) => u.task === 'image')!;
    assert.equal(image.status, 'cancelled');
    assert.equal(image.images, 1);
    assert.equal(image.model, 'image-model');
    assert.equal(image.totalTokens, null);
  } finally {
    s.close();
  }
});
test('C148 embedding reports token usage and temporary metadata retains no room or request history', async () => {
  const s = new SqliteRepository();
  try {
    const provider = new OllamaEmbeddings(
      { endpoint: 'http://127.0.0.1:11434', model: 'synthetic', version: '1' },
      async () => Response.json({ embeddings: [[1, 0]], prompt_eval_count: 4 }),
      s,
    );
    await provider.embed(['PRIVATE_BODY_CANARY'], undefined, {
      actorId: 'u',
      roomId: 'temporary-room',
      requestId: 'temporary-request',
      temporary: true,
    });
    const row = s.list<UsageRecord>('usage')[0]!;
    assert.equal(row.task, 'embedding');
    assert.equal(row.inputTokens, 4);
    assert.equal(row.roomId, undefined);
    assert.equal(row.requestId, undefined);
    assert.equal(JSON.stringify(row).includes('PRIVATE_BODY_CANARY'), false);
  } finally {
    s.close();
  }
});
test('C148 own usage API never includes another actors rows or counts', async (t) => {
  const { httpFixture } = await import('./http-helper.js'),
    f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = f.store.list<{ id: string }>('users')[0]!.id,
    other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    ledger = new UsageLedger(f.store);
  ledger.reserve(
    { provider: 'test', model: 'mine', task: 'text', context: { actorId: owner } },
    tokenUsage(0, 0, 0),
  );
  ledger.reserve(
    {
      provider: 'test',
      model: 'PRIVATE_OTHER_MODEL',
      task: 'text',
      context: { actorId: other.id },
    },
    tokenUsage(900, 1, 901),
  );
  const response = await f.request('/usage');
  assert.equal(response.body.totals.calls, 1);
  assert.equal(response.body.totals.totalTokens, 0);
  assert.equal(JSON.stringify(response.body).includes('PRIVATE_OTHER_MODEL'), false);
});
test('C153a partial token reporting keeps the priced reservation uncertain until all required units are observed', async () => {
  const { Pricebook } = await import('../packages/core/src/pricing.js'),
    s = new SqliteRepository(),
    ledger = new UsageLedger(s, () => 100),
    book = new Pricebook(s, () => 100);
  try {
    book.add({
      provider: 'test',
      model: 'partial',
      task: 'text',
      currency: 'USD',
      effectiveAt: 100,
      inputPerMillion: 1,
      outputPerMillion: 2,
    });
    const row = ledger.reserve({
      provider: 'test',
      model: 'partial',
      task: 'text',
      reservation: { inputTokens: 100, outputTokens: 100, totalTokens: 200 },
    });
    ledger.observe(row.id, tokenUsage(3, undefined, 5));
    ledger.finish(row.id, 'failed');
    assert.equal(s.get<UsageRecord>('usage', row.id)?.budgetState, 'uncertain');
    assert.ok(s.get<UsageRecord>('usage', row.id)!.reservation!.cost! > 0);
    ledger.observe(row.id, tokenUsage(3, 2, 5));
    ledger.finish(row.id, 'failed');
    assert.equal(s.get<UsageRecord>('usage', row.id)?.budgetState, 'settled');
    assert.equal(s.get<UsageRecord>('usage', row.id)?.status, 'failed');
  } finally {
    s.close();
  }
});
