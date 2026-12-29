import test from 'node:test';
import assert from 'node:assert/strict';
import { searchMemories } from '../packages/core/src/search.js';
const m = {
  id: 'game',
  ownerId: 'u',
  scopeId: 's',
  characterId: 'heesu',
  rating: 0 as const,
  expiresAt: 999,
  status: 'approved',
  text: '개발하는 게임은 별숲이야',
  sourceIds: ['s'],
  createdAt: 1,
  pinned: false,
  kind: 'fact' as const,
  keywords: ['게임'],
};
test('C21 Korean aliases retrieve relevant memory for twenty variants and ten unrelated queries recall nothing', () => {
  for (const q of [
    '게임 이름',
    '게임명',
    '겜 이름',
    '플젝 이름',
    '프로젝트 이름',
    '타이틀 뭐야',
    '게임 뭐였지',
    '내 게임',
    '게임 기억해',
    '겜 뭐더라',
    '프로젝트 알려줘',
    '플젝 알려줘',
    '게임 제목',
    '게임 이름 알려줘',
    '만들던 게임',
    '하던 프로젝트',
    '별숲 이야기',
    '겜 타이틀',
    '게임 관련',
    '프로젝트 기억',
  ])
    assert.equal(searchMemories([m], q)[0]?.id, 'game', q);
  for (const q of [
    '내일 날씨',
    '오늘 점심',
    '고양이 이름',
    '기차 시간',
    '수학 문제',
    '생일 선물',
    '전화 번호',
    '빨래 방법',
    '버스 정류장',
    '영화 감독',
  ])
    assert.deepEqual(searchMemories([m], q), [], q);
  assert.deepEqual(searchMemories([m], '게임', 1), []);
});
