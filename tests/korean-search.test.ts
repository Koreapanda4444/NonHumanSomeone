import test from 'node:test';
import assert from 'node:assert/strict';
import { searchMemories, terms } from '../packages/core/src/search.js';
import type { Memory } from '../packages/core/src/memory.js';
const base: Memory = {
  id: 'piano',
  ownerId: 'u',
  scopeId: 's',
  characterId: 'heesu',
  rating: 0,
  expiresAt: Number.MAX_SAFE_INTEGER,
  status: 'approved',
  text: '피아노 연습곡은 별숲',
  sourceIds: ['s'],
  createdAt: 10 * 86400000,
  pinned: false,
  kind: 'fact',
  keywords: ['피아노', '별숲'],
};
test('C122 Korean spacing particles aliases and explicit recording-time queries preserve meaningful matches', () => {
  for (const q of [
    '피 아 노 연습곡',
    '건반에서의 연습',
    'piano 곡',
    '별 숲 이야기',
    '별 숲을 기억해',
    '별 숲에 관해서',
    '피아노에선',
  ])
    assert.equal(searchMemories([base], q)[0]?.id, 'piano', q);
  assert.ok(terms('건반에게서').has('건반'));
  const old = { ...base, id: 'old', createdAt: base.createdAt - 86400000 };
  assert.deepEqual(
    searchMemories([old, base], '오늘 저장한 피아노', 5000, base.createdAt + 1000).map((m) => m.id),
    ['piano'],
  );
  assert.deepEqual(
    searchMemories([old, base], '어제 기록한 피아노', 5000, base.createdAt + 1000).map((m) => m.id),
    ['old'],
  );
  for (const q of ['외계 행성', '저녁 식단', '버스 정류장'])
    assert.equal(searchMemories([base], q).length, 0);
});
