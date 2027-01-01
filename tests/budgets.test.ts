import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { BudgetService } from '../packages/core/src/budgets.js';
import { UsageLedger, tokenUsage, type UsageRecord } from '../packages/core/src/usage.js';
import { GovernedProvider } from '../packages/providers/src/governance.js';
import { Pricebook } from '../packages/core/src/pricing.js';
const input = {
  system: 'rules',
  messages: [{ role: 'user' as const, content: 'hi' }],
  maxTokens: 20,
  context: { actorId: 'u' },
  budget: { inputTokens: 40, outputTokens: 20, totalTokens: 60 },
};
test('C150 atomic simultaneous reservations never exceed the remaining shared token allowance and settle reported units', async () => {
  const s = new SqliteRepository();
  new BudgetService(s).put({ scope: 'server', dailyTokens: 100 });
  let calls = 0,
    entered!: () => void,
    release!: () => void;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  const p = new GovernedProvider(
    {
      name: 'test',
      modelId: 'm',
      generate: async () => {
        calls++;
        entered();
        await gate;
        return { text: 'complete.', tokens: 30, usage: tokenUsage(20, 10, 30) };
      },
    },
    s,
  );
  try {
    const first = p.generate(input);
    await ready;
    await assert.rejects(p.generate(input), /quota_exceeded/);
    assert.equal(calls, 1);
    release();
    await first;
    await p.generate(input);
    assert.equal(calls, 2);
    await assert.rejects(p.generate(input), /quota_exceeded/);
    assert.equal(s.list('usage').length, 2);
  } finally {
    release();
    s.close();
  }
});
test('C150 failures cancellations and restart-uncertain usage keep reservations and their registered cost instead of becoming free', () => {
  const s = new SqliteRepository(),
    book = new Pricebook(s, () => 100),
    ledger = new UsageLedger(s, () => 100),
    budgets = new BudgetService(s);
  try {
    book.add({
      provider: 'test',
      model: 'm',
      currency: 'USD',
      effectiveAt: 100,
      inputPerMillion: 1,
      outputPerMillion: 1,
    });
    budgets.put({ scope: 'server', dailyCost: 0.0001, currency: 'USD' });
    const first = ledger.reserve({
      provider: 'test',
      model: 'm',
      task: 'text',
      reservation: input.budget,
    });
    ledger.finish(first.id, 'failed');
    assert.equal(s.get<UsageRecord>('usage', first.id)?.budgetState, 'uncertain');
    assert.ok(
      Math.abs(s.get<UsageRecord>('usage', first.id)!.reservation!.cost! - 0.00006) < 1e-12,
    );
    assert.throws(
      () =>
        ledger.reserve({ provider: 'test', model: 'm', task: 'text', reservation: input.budget }),
      /quota_exceeded/,
    );
    const other = new SqliteRepository();
    try {
      const l = new UsageLedger(other, () => 100),
        r = l.reserve({ provider: 'test', model: 'm', task: 'text', reservation: input.budget });
      new BudgetService(other).recover();
      assert.equal(other.get<UsageRecord>('usage', r.id)?.status, 'unknown');
      assert.equal(other.get<UsageRecord>('usage', r.id)?.reservation?.totalTokens, 60);
    } finally {
      other.close();
    }
  } finally {
    s.close();
  }
});
test('C150 server user task and personal limits combine and unpriced cost budgets reject calls before a provider runs', () => {
  const s = new SqliteRepository(),
    b = new BudgetService(s),
    l = new UsageLedger(s, () => 100);
  try {
    b.put({ scope: 'server', dailyCalls: 5 });
    b.put({ scope: 'user', actorId: 'u', dailyCalls: 1 });
    b.put({ scope: 'personal', actorId: 'u', dailyCalls: 99 });
    b.put({ scope: 'task', task: 'image', dailyImages: 0 });
    l.reserve({ provider: 'test', task: 'text', context: { actorId: 'u' } });
    assert.throws(
      () => l.reserve({ provider: 'test', task: 'text', context: { actorId: 'u' } }),
      /quota_exceeded/,
    );
    l.reserve({ provider: 'test', task: 'text', context: { actorId: 'v' } });
    assert.throws(
      () => l.reserve({ provider: 'test', task: 'image', reservation: { images: 1 } }),
      /quota_exceeded/,
    );
    b.put({ scope: 'user', actorId: 'fresh', dailyCost: 1, currency: 'USD' });
    assert.throws(
      () =>
        l.reserve({
          provider: 'test',
          task: 'text',
          context: { actorId: 'fresh' },
          reservation: input.budget,
        }),
      /quota_cost_unknown/,
    );
    assert.equal(s.list('usage').length, 2);
    assert.equal(
      b.own('v', 100).rules.some((r) => r.value.actorId === 'u'),
      false,
    );
  } finally {
    s.close();
  }
});
test('C150 personal budget API cannot overwrite owner allocations or another user and exposes only own daily usage', async (t) => {
  const { httpFixture } = await import('./http-helper.js'),
    f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = f.store.list<{ id: string }>('users')[0]!.id,
    other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  assert.equal(
    (await f.request('/admin/budgets', 'PUT', { scope: 'user', actorId: owner, dailyCalls: 1 }))
      .status,
    200,
  );
  assert.equal((await f.request('/budgets', 'PUT', { dailyCalls: 99 })).status, 200);
  assert.equal(
    (await f.request('/budgets', 'PUT', { actorId: other.id, dailyCalls: 100 })).status,
    400,
  );
  const view = await f.request('/budgets');
  assert.equal(view.status, 200);
  assert.equal(
    view.body.rules.some(
      (r: { value: { scope: string; dailyCalls: number } }) =>
        r.value.scope === 'user' && r.value.dailyCalls === 1,
    ),
    true,
  );
  assert.equal(
    (
      await f.request(
        '/admin/budgets',
        'PUT',
        { scope: 'server', dailyCalls: 0 },
        'nhs=' + f.auth.session(other.id).token,
      )
    ).status,
    403,
  );
});
