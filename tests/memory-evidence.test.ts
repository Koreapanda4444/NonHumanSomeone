import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './memory.test.js';
import { memoryEvidence } from '../packages/core/src/memory-types.js';
test('C119 importance source confirmation and age remain separate and correction excludes old inference', () => {
  const { s, ctx, service } = fixture();
  try {
    s.put('turns', {
      ...s.get<{ id: string }>('turns', 'source')!,
      sourceEventId: 'synthetic-source',
    });
    const m = service.propose(ctx, '게임 제목은 예전값', ['source']);
    s.put('memories', { ...m, importance: 100 });
    assert.equal(memoryEvidence(m, 200).sourceConfidence, 40);
    assert.equal(memoryEvidence(m, 200).ageMs, 100);
    const approved = service.approve('u', m.id, 200);
    assert.equal(memoryEvidence(approved, 300).confidenceReason, 'user_confirmed');
    assert.equal(approved.importance, 100);
    const corrected = service.correct({ ...ctx, now: 300 }, m.id, '게임 제목은 새값');
    assert.equal(corrected.confidence, 100);
    assert.equal(corrected.confidenceReason, 'user_correction');
    assert.equal(corrected.confirmedAt, 300);
    assert.equal(service.readable({ ...ctx, now: 300 }).length, 1);
    assert.equal(service.readable({ ...ctx, now: 300 })[0]!.text, '게임 제목은 새값');
    assert.equal(memoryEvidence(corrected, 300).sourceCount, 1);
  } finally {
    s.close();
  }
});
