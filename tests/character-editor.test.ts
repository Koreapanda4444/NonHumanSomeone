import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { characterDefinition } from '../packages/core/src/character-transfer.js';
test('C162 editing fields and per-task models persist as one character revision while invalid numbers/routes leave it intact', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  await f.request('/admin/models');
  const before = f.store.get<any>('characters', 'heesu')!,
    draft = characterDefinition(before);
  draft.traits.honesty = 77;
  draft.presentation.appearance = {
    features: '가상 인물',
    outfit: '일상복',
    palette: '푸른색',
    style: '삽화',
  };
  draft.language.expressions = ['그렇구나'];
  draft.models = {
    text: 'runtime-text',
    classification: 'runtime-text',
    summary: 'local',
    extraction: 'local',
  };
  assert.equal((await f.request('/characters/heesu', 'PATCH', draft)).status, 200);
  const rows = (await f.request('/characters')).body as any,
    after = rows.find((c: any) => c.id === 'heesu');
  assert.equal(after.traits.honesty, 77);
  assert.equal(after.models.summary, 'local');
  assert.equal(after.presentation.appearance.palette, '푸른색');
  const version = after.revision;
  assert.equal(
    (
      await f.request('/characters/heesu', 'PATCH', {
        ...draft,
        traits: { ...draft.traits, honesty: 101 },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await f.request('/characters/heesu', 'PATCH', {
        ...draft,
        models: { text: 'unregistered-model' },
      })
    ).status,
    400,
  );
  assert.equal(f.store.get<any>('characters', 'heesu')!.revision, version);
});
