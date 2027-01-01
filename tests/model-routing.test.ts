import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { ModelCatalog } from '../packages/core/src/models.js';
import { ModelRoutes } from '../packages/core/src/model-routing.js';
import { TaskRouter } from '../packages/providers/src/task-router.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { ModelJobs } from '../packages/core/src/model-jobs.js';
import { SummaryService } from '../packages/core/src/summaries.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import type { Memory } from '../packages/core/src/memory.js';
import { MemoryService } from '../packages/core/src/memory.js';
test('C147 the same source routes text classification summary and extraction only to their chosen models with character overrides', async () => {
  const store = new SqliteRepository(),
    catalog = new ModelCatalog(store),
    seen: { model: string; input: ModelInput }[] = [];
  for (const id of ['chat-a', 'chat-b', 'judge-a', 'sum-a', 'extract-a'])
    catalog.put({
      id,
      provider: 'mock',
      modelId: id,
      family: 'text',
      tasks: ['text', 'classification', 'summary', 'extraction'],
    });
  const provider = new TaskRouter(store, new MockProvider(), (entry) => ({
      name: 'mock',
      modelId: entry.modelId,
      generate: async (input) => {
        seen.push({ model: entry.modelId, input });
        return {
          text:
            input.purpose === 'classification'
              ? '{"behavior":"REPLY"}'
              : input.purpose === 'extraction'
                ? JSON.stringify({
                    candidates: [
                      { text: '나는 고양이를 좋아해', type: 'preference' },
                      { text: '내 친구는 의사야', type: 'fact' },
                      { text: '나는 우주에 살아', type: 'fact' },
                    ],
                  })
                : input.purpose === 'summary'
                  ? '사용자는 고양이를 좋아한다고 직접 말했다.'
                  : '반가워.',
          tokens: 1,
        };
      },
    })),
    engine = new Engine(store, provider);
  new ModelRoutes(store).setDefaults({
    text: 'chat-a',
    classification: 'judge-a',
    summary: 'sum-a',
    extraction: 'extract-a',
  });
  const event = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'one',
      occurredAt: Date.now(),
      text: '나는 고양이를 좋아해',
    }),
    room = engine.roomFor(event);
  store.put('settings', {
    id: 'memory-extraction:' + room.id,
    value: { enabled: true, maxCandidates: 3 },
  });
  try {
    const turn = (await engine.receive(event))!;
    assert.equal(turn.status, 'sent');
    const candidates = store.list<Memory>('memories');
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0]?.status, 'candidate');
    assert.equal(candidates[0]?.text, event.text);
    await provider.generate({
      purpose: 'classification',
      context: { characterId: 'heesu', revision: 1 },
      system: 'classify',
      messages: [{ role: 'user', content: event.text }],
      maxTokens: 20,
    });
    const ctx = { actorId: 'u', room, now: Date.now(), cap: 0 as const },
      summary = new SummaryService(store).propose(ctx, [turn.sourceEventId + ':user']);
    assert.equal(
      (await new ModelJobs(store, provider).summarize(ctx, summary)).status,
      'candidate',
    );
    assert.deepEqual(
      seen.map((s) => [s.input.purpose, s.model]),
      [
        ['extraction', 'extract-a'],
        ['text', 'chat-a'],
        ['classification', 'judge-a'],
        ['summary', 'sum-a'],
      ],
    );
    const chars = new CharacterCatalog(store),
      { revision: _revision, active: _active, ...base } = chars.get('heesu');
    const next = chars.publish('heesu', { ...base, models: { text: 'chat-b' } });
    chars.bind(room.id, 'heesu', next.revision);
    await engine.receive({ ...event, eventId: 'two', text: '또 이야기하자' });
    assert.equal(seen.filter((s) => s.input.purpose === 'text').at(-1)?.model, 'chat-b');
    assert.throws(() => chars.publish('heesu', { ...base, models: { text: 'not-registered' } }));
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C147 source revocation during model summary never restores the candidate and failed models do not approve facts', async () => {
  const s = new SqliteRepository(),
    engine = new Engine(s, new MockProvider()),
    models = new ModelCatalog(s);
  models.syncText(engine.provider);
  models.put({
    id: 'summary-model',
    provider: 'mock',
    modelId: 'summary-model',
    family: 'text',
    tasks: ['summary'],
  });
  new ModelRoutes(s).setDefaults({ summary: 'summary-model' });
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    senderId: 'u',
    roomId: 'r',
    eventId: 'source',
    occurredAt: Date.now(),
    text: '공개할 수 있는 원문',
  });
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  try {
    const turn = (await engine.receive(e))!,
      room = engine.roomFor(e),
      ctx = { actorId: 'u', room, now: Date.now(), cap: 0 as const },
      summary = new SummaryService(s).propose(ctx, [turn.sourceEventId + ':user']);
    const pending = new ModelJobs(s, {
      name: 'held',
      generate: async () => {
        entered();
        await gate;
        return { text: '늦은 요약', tokens: 1 };
      },
    }).summarize(ctx, summary);
    await ready;
    new MemoryService(s).invalidate(room.id, [turn.sourceEventId + ':user'], 'revoked', Date.now());
    release();
    await assert.rejects(pending);
    assert.equal(s.get<Memory>('summaries', summary.id)?.status, 'deleted');
    assert.equal(s.get<Memory>('summaries', summary.id)?.text, '');
  } finally {
    release();
    await engine.shutdown();
    s.close();
  }
});
test('C147 model summaries refresh only changed source ranges while preserving the current conversation segment', async () => {
  const s = new SqliteRepository(),
    engine = new Engine(s, new MockProvider()),
    catalog = new ModelCatalog(s);
  catalog.syncText(engine.provider);
  catalog.put({
    id: 'summary-model',
    provider: 'mock',
    modelId: 'summary-model',
    family: 'text',
    tasks: ['summary'],
  });
  new ModelRoutes(s).setDefaults({ summary: 'summary-model' });
  const e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'seed',
      occurredAt: Date.now(),
      text: 'source',
    }),
    room = engine.roomFor(e);
  for (let i = 0; i < 20; i++)
    s.put('turns', {
      id: 't' + i,
      roomId: room.id,
      segment: room.segment,
      role: i % 2 ? 'assistant' : 'user',
      senderId: i % 2 ? 'heesu' : 'u',
      text: 'source-' + i,
      at: Date.now(),
      expiresAt: Date.now() + 100000,
      status: 'sent',
      rating: 0,
      sequence: i + 2,
      sourceEventId: 'source-' + i,
    });
  let calls = 0;
  const jobs = new ModelJobs(s, {
    name: 'spy',
    generate: async () => {
      calls++;
      return { text: '출처를 보존한 요약', tokens: 1 };
    },
  });
  try {
    const context = { actorId: 'u', room, now: Date.now(), cap: 0 as const };
    assert.equal((await jobs.refresh(context, true)).length, 1);
    assert.equal((await jobs.refresh(context, true)).length, 0);
    const t = s.get<{ id: string }>('turns', 't0')!;
    s.put('turns', { ...t, text: 'corrected source' });
    assert.equal((await jobs.refresh(context, true)).length, 1);
    assert.equal(s.get<typeof room>('rooms', room.id)?.segment, room.segment);
    assert.equal(calls, 2);
  } finally {
    await engine.shutdown();
    s.close();
  }
});
