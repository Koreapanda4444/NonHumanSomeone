import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
import {
  exportCharacter,
  reviewCharacter,
  importCharacter,
} from '../packages/core/src/character-transfer.js';
test('C93 bundles contain only versioned character data, review is read-only, invalid and stale imports are atomic', () => {
  const store = new SqliteRepository(),
    catalog = new CharacterCatalog(store);
  catalog.create(heesu);
  store.put('memories', { id: 'secret', text: 'MEMORY_PRIVATE_CANARY' });
  store.put('users', { id: 'USER_PRIVATE_CANARY' });
  store.put('settings', { id: 'api-key', value: 'SECRET_CANARY' });
  try {
    const bundle = exportCharacter(store, 'heesu'),
      serialized = JSON.stringify(bundle);
    assert.doesNotMatch(
      serialized,
      /MEMORY_PRIVATE_CANARY|USER_PRIVATE_CANARY|SECRET_CANARY|revision|active/,
    );
    assert.equal(bundle.version, 1);
    assert.equal(bundle.character.presentation.avatarMediaId, null);
    const changed = {
      ...bundle,
      character: {
        ...bundle.character,
        name: '수정 희수',
        traits: { ...bundle.character.traits, honesty: 99 },
      },
    };
    const review = reviewCharacter(store, changed);
    assert.equal(catalog.get('heesu').revision, 1);
    assert.ok(review.changes.some((c) => c.path === 'traits.honesty'));
    for (const invalid of [
      { ...changed, version: 2 },
      { ...changed, users: ['private'] },
      { ...changed, character: { ...changed.character, memories: [] } },
    ])
      assert.throws(() => importCharacter(store, invalid, 1));
    assert.equal(catalog.get('heesu').revision, 1);
    assert.equal(importCharacter(store, changed, review.baseRevision).revision, 2);
    assert.throws(() => importCharacter(store, bundle, 1), /review again/);
    assert.equal(catalog.get('heesu').revision, 2);
    assert.equal(
      importCharacter(
        store,
        { ...bundle, character: { ...bundle.character, id: 'new-persona' } },
        0,
      ).revision,
      1,
    );
  } finally {
    store.close();
  }
});
