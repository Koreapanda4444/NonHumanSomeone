import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './memory.test.js';
test('C117 typed memories retain legacy provenance and schedule records do not create notifications', () => {
  const { s, ctx, service } = fixture();
  try {
    const old = service.propose(ctx, '게임 이름은 예제', ['source'], true);
    const { memoryType: _, ...legacy } = old;
    s.put('memories', legacy);
    assert.equal(service.readable(ctx)[0]!.memoryType, 'fact');
    const schedule = service.propose(ctx, '내일 일정', ['source'], true, [], {
      type: 'schedule',
      expiresAt: 1000,
    });
    assert.equal(schedule.memoryType, 'schedule');
    assert.equal(schedule.expiresAt, 1000);
    assert.equal(s.list('schedules').length, 0);
    assert.equal(schedule.sourceIds[0], 'source');
    assert.throws(() => service.propose(ctx, 'bad', ['source'], true, [], { expiresAt: 10 }));
    assert.equal(s.list('memories').length, 2);
  } finally {
    s.close();
  }
});
