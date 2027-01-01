import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, type Turn } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ImageController } from '../packages/core/src/images.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C139 duplicate requests share generation history and cancellation suppresses late image save and delivery', async () => {
  const s = new SqliteRepository(),
    engine = new Engine(s, new MockProvider());
  let calls = 0,
    saves = 0,
    release!: () => void,
    started!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    begin = new Promise<void>((r) => (started = r));
  s.put('settings', { id: 'images-enabled', value: true });
  const c = new ImageController(
    s,
    {
      name: 'mock',
      generate: async () => {
        calls++;
        started();
        await gate;
        return { bytes: new Uint8Array([1]), mime: 'image/png' };
      },
    },
    async () => {
      saves++;
      return 'asset';
    },
  );
  engine.options.image = (e, room, signal, job) =>
    c.handle({
      actorId: 'u',
      room,
      text: e.text,
      cap: 0,
      platform: 'web',
      deliverySupported: true,
      signal,
      job,
    });
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'image-one',
    occurredAt: Date.now(),
    text: '그림 만들어줘',
  });
  try {
    const first = engine.receive(e),
      second = engine.receive(e);
    await begin;
    const t = s.list<Turn>('turns').find((t) => t.role === 'assistant')!;
    assert.equal(t.imageGeneration?.status, 'generating');
    engine.cancel(t.id, 'u');
    release();
    await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.equal(saves, 0);
    assert.equal(s.get<Turn>('turns', t.id)?.status, 'cancelled');
    assert.equal(s.get<Turn>('turns', t.id)?.imageGeneration?.status, 'cancelled');
    assert.equal(s.list('outbox').length, 0);
  } finally {
    release();
    await engine.shutdown();
    s.close();
  }
});
test('C139 confirmation and regeneration retain one root request with distinct generation attempts', async () => {
  const s = new SqliteRepository(),
    engine = new Engine(s, new MockProvider());
  s.put('settings', { id: 'images-enabled', value: true });
  const c = new ImageController(
    s,
    { name: 'mock', generate: async () => ({ bytes: new Uint8Array([1]), mime: 'image/png' }) },
    async () => crypto.randomUUID(),
  );
  engine.options.image = (e, room, signal, job) =>
    c.handle({
      actorId: 'u',
      room,
      text: e.text,
      confirmed: e.imageConfirmed,
      cap: 0,
      platform: 'web',
      deliverySupported: true,
      signal,
      job,
    });
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'proposal',
    occurredAt: Date.now(),
    text: '사진 한 장',
  });
  try {
    const proposal = (await engine.receive(e))!,
      confirmed = (await engine.receive({ ...e, eventId: 'confirm', text: '응' }))!;
    assert.equal(proposal.imageGeneration?.status, 'awaiting_confirmation');
    assert.equal(confirmed.imageGeneration?.status, 'succeeded');
    assert.equal(confirmed.imageGeneration?.rootRequestId, proposal.imageGeneration?.rootRequestId);
    const regenerated = (await engine.receive({
      ...e,
      eventId: 'regenerate',
      text: '풍경 이미지 그려줘',
      regeneratedFrom: confirmed.id,
    }))!;
    assert.equal(
      regenerated.imageGeneration?.rootRequestId,
      confirmed.imageGeneration?.rootRequestId,
    );
    assert.notEqual(regenerated.imageGeneration?.requestId, confirmed.imageGeneration?.requestId);
  } finally {
    await engine.shutdown();
    s.close();
  }
});
