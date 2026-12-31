import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import { heesu } from '../characters/heesu.js';
test('C90 all twelve axes change observable generation guidance for the same input', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  const engine = new Engine(store, {
      name: 'spy',
      generate: async (input) => {
        inputs.push(input);
        return { text: '응답.', tokens: 1 };
      },
    }),
    catalog = new CharacterCatalog(store);
  const guide = () =>
    JSON.parse(inputs.at(-1)!.system.match(/^Behavior guidance: (.+)\. Serious context/m)![1]!);
  const expected = {
    energy: 'pace',
    playfulness: 'humor',
    empathy: 'acknowledgement',
    curiosity: 'questions',
    initiative: 'initiative',
    expression: 'affect',
    honesty: 'honesty',
    shyness: 'entry',
    volatility: 'sensitivity',
    confidence: 'confidence',
    sociability: 'sociability',
    seriousness: 'seriousness',
  };
  try {
    for (const [axis, field] of Object.entries(expected)) {
      const values = [];
      for (const value of [0, 100]) {
        const c = catalog.publish('heesu', {
            ...heesu,
            traits: { ...heesu.traits, seriousness: 0, [axis]: value },
          }),
          e = incomingSchema.parse({
            platform: 'web',
            accountId: 'local',
            senderId: 'u',
            roomId: 'r',
            eventId: axis + value,
            occurredAt: Date.now(),
            direct: true,
            text: '게임 계획을 같이 정리해줘',
          }),
          r = engine.roomFor(e);
        catalog.bind(r.id, 'heesu', c.revision);
        await engine.receive(e);
        values.push(guide()[field]);
      }
      assert.notEqual(values[0], values[1], axis);
    }
    assert.equal(inputs.length, 24);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
