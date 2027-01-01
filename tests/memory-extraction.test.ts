import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C118 optional local extraction produces bounded unapproved own-statement candidates without model guesses', async () => {
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'a',
      roomId: 'r',
      eventId: 'one',
      occurredAt: Date.now(),
      text: '나는 게임을 좋아해. 나는 음악을 좋아해. 내 친구는 피아노를 좋아해. 저는 글쓰기를 좋아해.',
    }),
    room = engine.roomFor(e);
  try {
    const source = await engine.receive(e);
    assert.equal(store.list('memories').length, 0);
    const service = new MemoryService(store),
      ctx = { actorId: 'a', room, now: Date.now(), cap: 0 as const };
    const candidates = service.extract(ctx, source!.sourceEventId + ':user', 2);
    assert.equal(candidates.length, 2);
    assert.ok(candidates.every((m) => m.status === 'candidate' && m.memoryType === 'preference'));
    assert.equal(service.readable(ctx).length, 0);
    assert.equal(service.extract(ctx, source!.sourceEventId + ':user', 2).length, 0);
    assert.throws(() => service.extract({ ...ctx, actorId: 'b' }, source!.sourceEventId + ':user'));
    assert.throws(() => service.extract(ctx, source!.id));
    assert.equal(provider.calls, 1);
    store.put('settings', {
      id: 'memory-extraction:' + room.id,
      value: { enabled: true, maxCandidates: 1 },
    });
    await engine.receive({ ...e, eventId: 'automatic', text: '나는 퍼즐을 좋아해' });
    assert.equal(store.list('memories').length, 3);
    assert.equal(provider.calls, 2);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
