import test from 'node:test';
import assert from 'node:assert/strict';
import { topicSignal } from '../packages/core/src/topic.js';
const topic = ['게임', '@게임', '구조', '가격'];
test('C78 Korean references short answers noise and topic shifts have separate reproducible evidence', () => {
  for (const text of [
    '그건 얼마야?',
    '그거 다시 설명해줘',
    '그럼 어떻게 하는데?',
    '게임 구조를 바꾸면?',
  ])
    assert.equal(topicSignal(text, topic, true).relation, 'continue', text);
  for (const text of ['액션', '응', '아니'])
    assert.equal(topicSignal(text, topic, true).relation, 'answer', text);
  for (const text of ['다른 얘긴데 오늘 날씨 어때?', '그건 그렇고 점심', '새로운 주제로 가자'])
    assert.equal(topicSignal(text, topic, true).relation, 'shift', text);
  for (const text of ['ㅋㅋ', 'ㅎㅎ', '...'])
    assert.equal(topicSignal(text, topic, true).relation, 'noise', text);
  for (const text of ['오늘 날씨 어때?', '희수야', '희수'])
    assert.equal(topicSignal(text, topic, true, ['희수', 'heesu']).score, 0, text);
  assert.equal(topicSignal('액션', topic, false).relation, 'unrelated');
});
