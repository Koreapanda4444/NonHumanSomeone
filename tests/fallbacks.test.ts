import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ModelCatalog } from '../packages/core/src/models.js';
import { TaskRouter } from '../packages/providers/src/task-router.js';
import { Fallbacks } from '../packages/core/src/fallbacks.js';
import { ProviderError } from '../packages/providers/src/http.js';
import type { UsageRecord } from '../packages/core/src/usage.js';
const input = {
  system: 'rules',
  messages: [{ role: 'user' as const, content: 'hello' }],
  maxTokens: 20,
  context: { actorId: 'u', requestId: 'one' },
};
function fixture(error: Error, accept = true, secondaryFails = 0) {
  const s = new SqliteRepository();
  let primary = 0,
    secondary = 0;
  const router = new TaskRouter(
    s,
    {
      name: 'openai',
      modelId: 'first',
      generate: async () => {
        primary++;
        throw error;
      },
    },
    () => ({
      name: 'gemini',
      modelId: 'second',
      generate: async () => {
        secondary++;
        if (secondary <= secondaryFails) throw new ProviderError('transient');
        return { text: 'complete.', tokens: 1 };
      },
    }),
  );
  new ModelCatalog(s).put({
    id: 'secondary',
    provider: 'gemini',
    modelId: 'second',
    family: 'text',
    tasks: ['text', 'summary', 'extraction'],
  });
  const service = new Fallbacks(s);
  service.setPolicy({
    enabled: true,
    pairs: [{ id: 'accepted', primary: 'runtime-text', secondary: 'secondary', tasks: ['text'] }],
  });
  if (accept) service.setConsent('u', { enabled: true, pairIds: ['accepted'] });
  return { s, router, service, counts: () => ({ primary, secondary }) };
}
test('C152 administrator allowlist and user-specific explicit consent are both required and disabled by default', async () => {
  const defaultStore = new SqliteRepository();
  assert.equal(new Fallbacks(defaultStore).policy().enabled, false);
  defaultStore.close();
  const f = fixture(new ProviderError('transient'), false);
  try {
    await assert.rejects(f.router.generate(input));
    assert.equal(f.counts().secondary, 0);
    assert.equal(f.counts().primary, 3);
    assert.equal(f.service.consent('other').enabled, false);
  } finally {
    f.s.close();
  }
});
test('C152 one primary attempt and secondary retries share a total three-call ceiling and retain failed usage', async () => {
  const f = fixture(new ProviderError('transient'), true, 1);
  try {
    const result = await f.router.generate(input);
    assert.equal(result.routing?.fallback, true);
    assert.equal(result.routing?.attempts, 3);
    assert.deepEqual(f.counts(), { primary: 1, secondary: 2 });
    const rows = f.s.list<UsageRecord>('usage');
    assert.equal(rows.length, 3);
    assert.equal(rows[0]?.status, 'failed');
    assert.equal(rows[0]?.totalTokens, null);
    assert.equal(rows[0]?.reservation?.totalTokens! > 0, true);
  } finally {
    f.s.close();
  }
});
for (const code of ['billing', 'authentication', 'rate_limit', 'daily_limit', 'refusal'])
  test(`C152 ${code} never switches providers`, async () => {
    const f = fixture(new ProviderError(code));
    try {
      await assert.rejects(f.router.generate(input));
      assert.equal(f.counts().secondary, 0);
      assert.ok(f.counts().primary <= 3);
    } finally {
      f.s.close();
    }
  });
test('C152 started output or delivery and exhausted attempts prevent switching', async () => {
  for (const deliveryStarted of [false, true]) {
    const error = Object.assign(
        new ProviderError('transient'),
        deliveryStarted ? {} : { outputStarted: true },
      ),
      f = fixture(error);
    try {
      await assert.rejects(f.router.generate({ ...input, deliveryStarted: () => deliveryStarted }));
      assert.equal(f.counts().secondary, 0);
      assert.equal(f.counts().primary, 1);
    } finally {
      f.s.close();
    }
  }
  const f = fixture(new ProviderError('transient'), true, 10);
  try {
    await assert.rejects(f.router.generate(input));
    assert.equal(f.counts().primary + f.counts().secondary, 3);
  } finally {
    f.s.close();
  }
});
test('C152 revoking consent while the primary is pending prevents any alternate request', async () => {
  const s = new SqliteRepository();
  let entered!: () => void,
    release!: () => void,
    secondary = 0;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r)),
    router = new TaskRouter(
      s,
      {
        name: 'openai',
        modelId: 'first',
        generate: async () => {
          entered();
          await gate;
          throw new ProviderError('transient');
        },
      },
      () => ({
        name: 'gemini',
        generate: async () => {
          secondary++;
          return { text: 'complete.', tokens: 1 };
        },
      }),
    );
  new ModelCatalog(s).put({
    id: 'secondary',
    provider: 'gemini',
    modelId: 'second',
    family: 'text',
    tasks: ['text'],
  });
  const service = new Fallbacks(s);
  service.setPolicy({
    enabled: true,
    pairs: [{ id: 'pair', primary: 'runtime-text', secondary: 'secondary', tasks: ['text'] }],
  });
  service.setConsent('u', { enabled: true, pairIds: ['pair'] });
  try {
    const pending = router.generate(input);
    await ready;
    service.setConsent('u', { enabled: false, pairIds: [] });
    release();
    await assert.rejects(pending);
    assert.equal(secondary, 0);
  } finally {
    release();
    s.close();
  }
});
