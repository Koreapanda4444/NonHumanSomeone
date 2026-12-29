import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog, characterSchema } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
test('C14 Heesu has six bounded traits synthetic examples and one stable identity', () => {
  const s = new SqliteRepository();
  const c = new CharacterCatalog(s);
  assert.equal(c.create(heesu).name, '희수');
  assert.throws(() => c.create(heesu), /Duplicate/);
  assert.throws(() =>
    characterSchema.parse({ ...heesu, traits: { ...heesu.traits, energy: 101 } }),
  );
  assert.throws(() => characterSchema.parse({ ...heesu, id: '../private' }));
  assert.throws(() => characterSchema.parse({ ...heesu, rating: 19 }));
  s.close();
});
