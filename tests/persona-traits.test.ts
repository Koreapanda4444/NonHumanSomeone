import test from 'node:test';
import assert from 'node:assert/strict';
import { CharacterCatalog, characterSchema } from '../packages/core/src/characters.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { heesu } from '../characters/heesu.js';
test('C86 twelve bounded axes read six-axis definitions with neutral defaults without overwriting revisions', () => {
  const store = new SqliteRepository(),
    catalog = new CharacterCatalog(store);
  const {
    honesty: _,
    shyness: __,
    volatility: ___,
    confidence: ____,
    sociability: _____,
    seriousness: ______,
    ...oldTraits
  } = heesu.traits;
  const old = { ...heesu, traits: oldTraits };
  try {
    store.put('characters', { ...old, revision: 1, active: true });
    store.put('character_revisions', {
      ...old,
      id: 'heesu:1',
      characterId: 'heesu',
      revision: 1,
      active: true,
    });
    assert.equal(Object.keys(catalog.get('heesu').traits).length, 12);
    for (const axis of [
      'honesty',
      'shyness',
      'volatility',
      'confidence',
      'sociability',
      'seriousness',
    ] as const)
      assert.equal(catalog.revision('heesu', 1).traits[axis], 50);
    assert.equal(
      Object.keys(store.get<{ id: string; traits: object }>('characters', 'heesu')!.traits).length,
      6,
    );
    for (const axis of Object.keys(heesu.traits))
      for (const value of [-1, 101, 1.5])
        assert.equal(
          characterSchema.safeParse({ ...heesu, traits: { ...heesu.traits, [axis]: value } })
            .success,
          false,
        );
    assert.deepEqual(
      catalog.publish('heesu', { ...heesu, traits: { ...heesu.traits, honesty: 90 } }).traits
        .honesty,
      90,
    );
  } finally {
    store.close();
  }
});
