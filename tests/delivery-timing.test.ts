import test from 'node:test';
import assert from 'node:assert/strict';
import { TypingLease } from '../packages/core/src/delivery-timing.js';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C102 typing refreshes only while allowed work is active and stops on completion or revocation', async () => {
  let calls = 0,
    allowed = true;
  const lease = new TypingLease(
    async () => {
      calls++;
    },
    () => allowed,
    10,
  );
  assert.equal(calls, 0);
  lease.start();
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(calls >= 2);
  lease.stop();
  const stopped = calls;
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(calls, stopped);
  lease.start();
  allowed = false;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lease.active, false);
  lease.stop();
});
test('C102 web pieces persist incrementally with a real interval and immediate mode skips the wait', async () => {
  const text = [
      '첫째 ' + '가'.repeat(70) + '.',
      '둘째 ' + '나'.repeat(70) + '.',
      '셋째 ' + '다'.repeat(70) + '.',
    ].join('\n\n'),
    store = new SqliteRepository();
  let calls = 0;
  const engine = new Engine(store, {
      name: 'spy',
      generate: async () => {
        calls++;
        return { text, tokens: 1 };
      },
    }),
    event = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'one',
      occurredAt: Date.now(),
      direct: true,
      text: '자세히 설명',
    }),
    room = engine.roomFor(event);
  const observed: { at: number; count: number }[] = [];
  const unsubscribe = engine.progress.subscribe((p) => {
    if (p.status === 'delivering')
      observed.push({ at: Date.now(), count: engine.findTurn(p.turnId)!.deliveredPieces! });
  });
  try {
    store.put('settings', {
      id: 'message-composition:' + room.id,
      value: { frequency: 100, maxPieces: 3, gapMs: 100, immediate: false },
    });
    await engine.receive(event);
    assert.deepEqual(
      observed.map((o) => o.count),
      [1, 2, 3],
    );
    assert.ok(observed[1]!.at - observed[0]!.at >= 90);
    assert.equal(calls, 1);
    store.put('settings', {
      id: 'message-composition:' + room.id,
      value: { frequency: 100, maxPieces: 3, gapMs: 3000, immediate: true },
    });
    const start = Date.now();
    await engine.receive({ ...event, eventId: 'two' });
    assert.ok(Date.now() - start < 2000);
    assert.equal(calls, 2);
  } finally {
    unsubscribe();
    await engine.shutdown();
    store.close();
  }
});
