import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C113 real human requests update scoped first/last/topic history while commands bots duplicates and regeneration do not inflate it', async () => {
  const store = new SqliteRepository();
  let now = 1000;
  const engine = new Engine(store, new MockProvider(), { now: () => now }),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'a',
      roomId: 'r',
      eventId: 'one',
      occurredAt: now,
      text: '게임 이야기',
    });
  const r = engine.roomFor(e);
  try {
    const first = await engine.receive(e);
    await engine.receive(e);
    await engine.receive({ ...e, eventId: 'bot', bot: true });
    await engine.receive({ ...e, eventId: 'command', kind: 'command', text: '!status' });
    await engine.receive({ ...e, eventId: 'regen', regeneratedFrom: first!.id });
    assert.deepEqual(engine.interactionHistory('a', r.id), {
      firstAt: 1000,
      lastAt: 1000,
      count: 1,
      topics: ['게임', '이야기'],
    });
    now = 2000;
    await engine.receive({ ...e, eventId: 'two', text: '피아노 연습' });
    const history = engine.interactionHistory('a', r.id);
    assert.equal(history.count, 2);
    assert.equal(history.firstAt, 1000);
    assert.equal(history.lastAt, 2000);
    assert.ok(history.topics.includes('피아노'));
    assert.equal(engine.interactionHistory('a', r.id, true).count, 0);
    assert.throws(() => engine.interactionHistory('b', r.id), /Forbidden/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
