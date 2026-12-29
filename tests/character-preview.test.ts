import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
test('C42 unsaved preview and revision restoration leave conversation state independent', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const catalog = new CharacterCatalog(f.store),
    original = catalog.get('heesu');
  const { revision, active, ...draft } = original;
  const before = JSON.stringify(f.store.list('characters'));
  const preview = await f.request('/characters/heesu/preview', 'POST', {
    text: 'hello',
    character: { ...draft, style: { ...draft.style, address: '테스터' } },
  });
  assert.equal(preview.status, 200);
  assert.equal(JSON.stringify(f.store.list('characters')), before);
  assert.equal(f.store.list('turns').length, 0);
  catalog.publish('heesu', { ...draft, name: 'Revised' });
  assert.equal(
    (await f.request('/characters/heesu/restore', 'POST', { revision: 1 })).body.revision,
    3,
  );
  assert.equal(catalog.get('heesu').name, original.name);
});
