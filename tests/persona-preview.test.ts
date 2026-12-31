import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { heesu } from '../characters/heesu.js';
import type { ModelInput } from '../packages/core/src/types.js';
test('C94 expanded fields clone restore compare and preview without writing conversation memory or state', async (t) => {
  const inputs: ModelInput[] = [];
  const f = await httpFixture(t, undefined, {
    name: 'spy',
    generate: async (i) => {
      inputs.push(i);
      return { text: '완성된 미리보기.', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const edited = {
    ...heesu,
    aliases: ['확장 별명'],
    fictionalBirthday: '12-31',
    values: ['새 가치관'],
    language: { ...heesu.language, avoid: ['피할 말'] },
    traits: { ...heesu.traits, honesty: 99 },
    presentation: { ...heesu.presentation, defaultVoice: 'marin' },
  };
  assert.equal((await f.request('/characters/heesu', 'PATCH', edited)).status, 200);
  const before = JSON.stringify(
    ['turns', 'memories', 'interaction_states'].map((table) => f.store.list(table as 'turns')),
  );
  const result = await f.request('/characters/heesu/preview', 'POST', {
    text: '어떻게 해?',
    character: edited,
    comparisonRevision: 1,
  });
  assert.equal(result.status, 200);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0]!.messages[0]!.content, inputs[1]!.messages[0]!.content);
  assert.ok(
    result.body.comparison.changes.some(
      (c: { path: string }) => c.path === 'presentation.defaultVoice',
    ),
  );
  assert.equal(
    JSON.stringify(
      ['turns', 'memories', 'interaction_states'].map((table) => f.store.list(table as 'turns')),
    ),
    before,
  );
  const clone = await f.request('/characters/heesu/clone', 'POST', { id: 'copy' });
  assert.equal(clone.body.traits.honesty, 99);
  assert.equal(clone.body.presentation.defaultVoice, 'marin');
  assert.deepEqual(clone.body.values, edited.values);
  await f.request('/characters/heesu/restore', 'POST', { revision: 1 });
  const revisions = (await f.request('/characters/heesu/revisions')).body as unknown as {
    revision: number;
    aliases: string[];
  }[];
  assert.deepEqual(revisions.find((r) => r.revision === 3)!.aliases, heesu.aliases);
});
