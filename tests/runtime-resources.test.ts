import test from 'node:test';
import assert from 'node:assert/strict';
import { BurstBuffer, type Timer } from '../packages/core/src/bursts.js';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
const event = incomingSchema.parse({
  platform: 'web',
  accountId: 'local',
  senderId: 'u',
  roomId: 'r',
  eventId: 'e',
  occurredAt: 1000,
  text: '게임',
});
test('C182 settled burst replay IDs have a bounded heap cache instead of retaining every historical ID', async () => {
  const tasks = new Set<() => void>();
  const schedule: Timer = (_ms, run) => {
    tasks.add(run);
    return () => {
      tasks.delete(run);
    };
  };
  const buffer = new BurstBuffer(1, schedule);
  for (let i = 0; i < 5000; i++) {
    const work = buffer.push({ ...event, eventId: String(i) });
    for (const run of [...tasks]) run();
    await work;
  }
  assert.ok(
    Reflect.get(buffer, 'seen').size <= 4096,
    `Historical IDs retained: ${Reflect.get(buffer, 'seen').size}`,
  );
  buffer.cancel();
  assert.equal(tasks.size, 0);
});
test('C182 cancelling completed turns and drained queued work releases cancellation markers', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, {
      name: 'mock',
      generate: async () => ({ text: '완료.', tokens: 1 }),
    });
  try {
    for (let i = 0; i < 20; i++) {
      const turn = await engine.receive({ ...event, eventId: String(i), occurredAt: Date.now() });
      engine.cancel(turn!.id, 'u');
    }
    await engine.drain();
    assert.equal(Reflect.get(engine, 'cancelled').size, 0);
  } finally {
    await engine.shutdown();
    store.close();
  }
});

test('C182 continuous bursts flush bounded groups without dropping source IDs or retaining pending timers', async () => {
  const tasks = new Set<() => void>();
  const buffer = new BurstBuffer(1000, (_ms, run) => {
    tasks.add(run);
    return () => {
      tasks.delete(run);
    };
  });
  const jobs = [];
  for (let i = 0; i < 45; i++) jobs.push(buffer.push({ ...event, eventId: 'continuous-' + i }));
  for (const run of [...tasks]) run();
  const merged = (await Promise.all(jobs)).filter(Boolean);
  assert.equal(merged.length, 3);
  assert.deepEqual(
    merged.flatMap((e) => e!.sourceEventIds),
    Array.from({ length: 45 }, (_, i) => 'continuous-' + i),
  );
  assert.deepEqual(buffer.stats(), { groups: 0, pendingIds: 0, recentIds: 45, timers: 0 });
  buffer.cancel();
  assert.equal(tasks.size, 0);
});
test('C182 a real short resource rehearsal is labelled short rather than a thirty-minute pass', async () => {
  const { runSoak, soakOptions } = await import('../scripts/soak.js');
  assert.throws(() => soakOptions(['--seconds=0']));
  assert.throws(() => soakOptions(['--unknown=1']));
  assert.equal(soakOptions([]).seconds, 1805);
  const result = await runSoak({ seconds: 1, interval: 1 });
  assert.equal(result.longRun, false);
  assert.equal(result.status, 'short_run_passed_not_long_run');
  assert.equal(result.final.mediaFiles, 0);
});
