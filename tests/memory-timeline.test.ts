import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './memory.test.js';
test('C121 future replacements current corrections cancellation and recheck have explicit effective windows', () => {
  const { s, ctx, service } = fixture();
  try {
    s.put('turns', { ...s.get<{ id: string }>('turns', 'source')!, sourceEventId: 'synthetic' });
    const old = service.propose(ctx, '나는 커피를 좋아해', ['source'], true, [], {
        type: 'preference',
      }),
      next = service.revise(ctx, old.id, {
        operation: 'replace',
        text: '나는 차를 좋아해',
        validFrom: 200,
      });
    assert.equal(next.validFrom, 200);
    assert.deepEqual(
      service.readable({ ...ctx, now: 199 }).map((m) => m.text),
      ['나는 커피를 좋아해'],
    );
    assert.deepEqual(
      service.readable({ ...ctx, now: 200 }).map((m) => m.text),
      ['나는 차를 좋아해'],
    );
    assert.ok(service.excludedSources({ ...ctx, now: 200 }).has('source'));
    service.revise({ ...ctx, now: 300 }, next.id, { operation: 'recheck' });
    assert.equal(service.readable({ ...ctx, now: 300 }).length, 0);
    assert.equal(s.get<{ id: string; status: string }>('memories', next.id)!.status, 'recheck');
    const another = service.propose(ctx, '다른 사실', ['source'], true);
    service.revise(ctx, another.id, { operation: 'cancel' });
    assert.equal(
      s.get<{ id: string; status: string }>('memories', another.id)!.status,
      'cancelled',
    );
  } finally {
    s.close();
  }
});
