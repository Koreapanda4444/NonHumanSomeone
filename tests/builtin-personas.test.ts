import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
import { dam } from '../characters/dam.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C91 fresh stock personas contrast while user revisions survive restart and switching isolates context', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  const provider = {
    name: 'spy',
    generate: async (input: ModelInput) => {
      inputs.push(input);
      return { text: '완성된 응답.', tokens: 1 };
    },
  };
  let engine = new Engine(store, provider),
    catalog = new CharacterCatalog(store);
  try {
    assert.equal(catalog.get('heesu').style.length, 'short');
    assert.equal(catalog.get('dam').style.speech, 'polite');
    assert.notEqual(heesu.traits.initiative, dam.traits.initiative);
    const edited = catalog.publish('heesu', { ...heesu, background: '사용자 편집 보존' });
    await engine.shutdown();
    engine = new Engine(store, provider);
    catalog = new CharacterCatalog(store);
    assert.equal(catalog.get('heesu').revision, edited.revision);
    assert.equal(catalog.get('heesu').background, '사용자 편집 보존');
    const e = incomingSchema.parse({
        platform: 'web',
        accountId: 'local',
        senderId: 'u',
        roomId: 'r',
        eventId: 'first',
        occurredAt: Date.now(),
        direct: true,
        text: 'CHARACTER_A_PRIVATE_CANARY',
      }),
      room = engine.roomFor(e);
    await engine.receive(e);
    catalog.bind(room.id, 'dam');
    await engine.receive({ ...e, eventId: 'second', text: '설명해줘' });
    assert.equal(JSON.stringify(inputs.at(-1)).includes('CHARACTER_A_PRIVATE_CANARY'), false);
    assert.match(inputs.at(-1)!.system, /fictional AI character/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
