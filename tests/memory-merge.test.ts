import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './memory.test.js';
test('C120 same-owner same-scope merge preserves sources and undo while excluding other namesakes and rooms', () => {
  const { s, ctx, service } = fixture();
  try {
    s.put('turns', {
      ...s.get<{ id: string }>('turns', 'source')!,
      id: 'source-two',
      sequence: 2,
      sourceEventId: 'synthetic-two',
    });
    const a = service.propose(ctx, '게임 이름은 별숲', ['source'], true),
      b = service.propose(ctx, '게임 이름은 별숲', ['source-two'], true);
    s.put('memories', { ...a, id: 'other-owner', ownerId: 'namesake' });
    s.put('memories', { ...a, id: 'other-room', scopeId: 'another-scope' });
    assert.deepEqual(
      service.duplicates(ctx, a.id).map((r) => r.memory.id),
      [b.id],
    );
    assert.throws(() => service.merge(ctx, [a.id, 'other-owner'], a.id));
    assert.throws(() => service.merge(ctx, [a.id, 'other-room'], a.id));
    const merged = service.merge(ctx, [a.id, b.id], a.id);
    assert.deepEqual(new Set(merged.sourceIds), new Set(['source', 'source-two']));
    assert.equal(service.readable(ctx).filter((m) => m.ownerId === 'u').length, 1);
    const restored = service.unmerge(ctx, merged.id);
    assert.equal(restored.length, 2);
    assert.ok(restored.every((m) => m.status === 'approved'));
    assert.deepEqual(
      restored.map((m) => m.sourceIds),
      [['source'], ['source-two']],
    );
    assert.equal(s.get<{ id: string; text: string }>('turns', 'source')!.text, 'synthetic fact');
  } finally {
    s.close();
  }
});
