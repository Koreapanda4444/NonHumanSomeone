import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ModelRequests } from '../packages/core/src/model-requests.js';
import { TaskRouter } from '../packages/providers/src/task-router.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { ModelCatalog } from '../packages/core/src/models.js';
import { ModelRoutes } from '../packages/core/src/model-routing.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import { inputTokens } from '../packages/core/src/context-window.js';
import type { Room } from '../packages/core/src/ports.js';
import type { ModelInput } from '../packages/core/src/types.js';
const base: ModelInput = {
  system: 'rules',
  messages: [{ role: 'user', content: 'PRIVATE_BODY_CANARY' }],
  maxTokens: 20,
  context: { actorId: 'u', requestId: 'one' },
};
test('C151 same request ID shares one in-flight call while distinct IDs with identical text remain independent and completed requests never regenerate', async () => {
  const s = new SqliteRepository(),
    requests = new ModelRequests(s);
  let calls = 0,
    release!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    work = async () => {
      calls++;
      await gate;
      return { text: 'PRIVATE_OUTPUT_CANARY', tokens: 1 };
    };
  try {
    const a = requests.run(base, 'mock', work),
      b = requests.run(base, 'mock', work);
    await new Promise((r) => setImmediate(r));
    assert.equal(calls, 1);
    await assert.rejects(
      requests.run({ ...base, messages: [{ role: 'user', content: 'changed' }] }, 'mock', work),
      /duplicate_request_changed/,
    );
    release();
    assert.deepEqual(await a, await b);
    await assert.rejects(requests.run(base, 'mock', work), /duplicate_request_completed/);
    await requests.run({ ...base, context: { ...base.context, requestId: 'two' } }, 'mock', work);
    assert.equal(calls, 2);
    assert.equal(requests.stats().cachedBodies, 0);
    assert.doesNotMatch(
      JSON.stringify(s.list('settings')),
      /PRIVATE_BODY_CANARY|PRIVATE_OUTPUT_CANARY/,
    );
  } finally {
    release();
    s.close();
  }
});
test('C151 current scoped approvals are rechecked after model work and withdrawn compressed summaries cannot be reused', async () => {
  const s = new SqliteRepository(),
    catalog = new ModelCatalog(s);
  new CharacterCatalog(s).create(heesu);
  const room = {
    id: 'r',
    kind: 'personal',
    ownerId: 'u',
    platform: 'web',
    accountId: 'local',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  } as Room;
  s.put('rooms', room);
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  catalog.put({
    id: 'small',
    provider: 'mock',
    modelId: 'small',
    family: 'text',
    tasks: ['text'],
    contextTokens: 1200,
    maxOutputTokens: 20,
  });
  const seen: ModelInput[] = [];
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r)),
    router = new TaskRouter(s, new MockProvider(), () => ({
      name: 'mock',
      modelId: 'small',
      generate: async (i) => {
        seen.push(i);
        entered();
        await gate;
        return { text: 'complete.', tokens: 1 };
      },
    }));
  new ModelRoutes(s).setDefaults({ text: 'small' });
  const sourceIds: string[] = [];
  for (let i = 0; i < 18; i++) {
    const id = 'source-' + i;
    sourceIds.push(id);
    s.put('turns', {
      id,
      roomId: 'r',
      segment: 's',
      senderId: 'u',
      role: 'user',
      status: 'sent',
      expiresAt: Date.now() + 100000,
      rating: 0,
      text: 'old context '.repeat(80),
      sequence: i + 2,
    });
  }
  s.put('summaries', {
    id: 'summary',
    ownerId: 'u',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    rating: 0,
    status: 'approved',
    expiresAt: Date.now() + 100000,
    sourceIds,
    text: 'PRIVATE_SUMMARY_CANARY',
    createdAt: 1,
  });
  const input: ModelInput = {
    system: 'rules',
    messages: [
      ...sourceIds.map((id) => ({
        role: 'user' as const,
        content: 'old context '.repeat(80),
        sourceId: id,
      })),
      { role: 'user', content: 'current question', pinned: true },
    ],
    maxTokens: 20,
    context: {
      actorId: 'u',
      requestId: 'compressed',
      roomId: 'r',
      characterId: 'heesu',
      revision: 1,
      sourceIds,
      segment: 's',
      policyVersion: 1,
      cap: 0,
    },
  };
  try {
    const pending = router.generate(input);
    await ready;
    assert.match(JSON.stringify(seen[0]?.messages), /PRIVATE_SUMMARY_CANARY/);
    assert.ok(inputTokens(seen[0]!) + 20 + 128 <= 1200);
    s.put('summaries', { ...s.get<{ id: string }>('summaries', 'summary')!, status: 'candidate' });
    release();
    await assert.rejects(pending, /scope_changed/);
    await router.generate({ ...input, context: { ...input.context, requestId: 'after-withdraw' } });
    assert.doesNotMatch(JSON.stringify(seen[1]?.messages), /PRIVATE_SUMMARY_CANARY/);
    assert.equal(router.requests.stats().cachedBodies, 0);
  } finally {
    release();
    s.close();
  }
});
test('C151 cancellation and temporary disposal release pending markers without retaining bodies or resurrecting late state', async () => {
  const s = new SqliteRepository(),
    requests = new ModelRequests(s),
    abort = new AbortController();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const input = {
    ...base,
    signal: abort.signal,
    context: { ...base.context, temporary: true, roomId: undefined },
  };
  try {
    const pending = requests.run(input, 'mock', async () => {
      await gate;
      return { text: 'PRIVATE_TEMPORARY_CANARY', tokens: 1 };
    });
    abort.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    release();
    await new Promise((r) => setImmediate(r));
    assert.equal(requests.stats().pending, 0);
    assert.equal(requests.stats().durableMarkers, 0);
    assert.equal(requests.stats().cachedBodies, 0);
    const other = new ModelRequests(s);
    s.put('settings', {
      id: 'model-request:interrupted',
      signature: 'synthetic',
      status: 'pending',
      at: 1,
    });
    other.recover();
    assert.equal(
      s.get<{ id: string; status: string }>('settings', 'model-request:interrupted')?.status,
      'unknown',
    );
  } finally {
    release();
    s.close();
  }
});
test('C151 closing a temporary room clears its metadata and a late completion cannot overwrite the new room request', async () => {
  const s = new SqliteRepository(),
    requests = new ModelRequests(s);
  s.put('rooms', {
    id: 'temporary',
    kind: 'temporary',
    ownerId: 'u',
    characterId: 'heesu',
    segment: 's',
    policyVersion: 1,
  });
  s.put('members', { id: 'm', roomId: 'temporary', userId: 'u' });
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    input = { ...base, context: { ...base.context, temporary: true, roomId: 'temporary' } };
  try {
    const old = requests.run(input, 'mock', async () => {
      await gate;
      return { text: 'old', tokens: 1 };
    });
    requests.clearRoom('temporary');
    const current = await requests.run(input, 'mock', async () => ({ text: 'new', tokens: 1 }));
    assert.equal(current.text, 'new');
    release();
    await assert.rejects(old, /scope_changed/);
    assert.equal(requests.stats().pending, 0);
    requests.clearRoom('temporary');
    assert.equal(requests.stats().temporaryMarkers, 0);
    assert.equal(requests.stats().durableMarkers, 0);
  } finally {
    release();
    s.close();
  }
});
