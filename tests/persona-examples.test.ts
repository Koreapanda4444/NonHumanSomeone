import test from 'node:test';
import assert from 'node:assert/strict';
import { heesu } from '../characters/heesu.js';
import { selectExamples } from '../packages/core/src/persona-examples.js';
import { instructions } from '../packages/core/src/style.js';
test('C89 only matching bounded scenario examples enter instructions and examples trim before required settings', () => {
  const character = {
    ...heesu,
    examples: [
      { scenario: 'greeting' as const, user: '안녕', assistant: '인사_CANARY' },
      { scenario: 'question' as const, user: '왜?', assistant: '질문_CANARY' },
      { scenario: 'serious' as const, user: '힘들어', assistant: '진지_CANARY' },
    ],
  };
  assert.equal(selectExamples(character, '안녕', 1000).length, 1);
  const question = instructions(character, {}, 0, { text: '어떻게 해?' });
  assert.match(question, /질문_CANARY/);
  assert.doesNotMatch(question, /인사_CANARY|진지_CANARY/);
  const tight = instructions(character, { speech: 'polite' }, 0, {
    text: '어떻게 해?',
    maxChars: 100,
  });
  assert.match(tight, /Speech=polite/);
  assert.doesNotMatch(tight, /질문_CANARY/);
  assert.match(tight, /Examples: \[\]/);
  assert.deepEqual(selectExamples(character, '힘들어', 3), []);
});
