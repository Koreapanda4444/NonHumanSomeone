import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
import { emotionBaseline } from '../packages/core/src/emotions.js';
import { stateKey } from '../packages/core/src/state.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C108 current serious intent overrides prior joy and fatigue changes length without overriding explicit settings', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  const engine = new Engine(
      store,
      {
        name: 'spy',
        generate: async (i) => {
          inputs.push(i);
          return { text: '차분하게 들을게. ㅋㅋ 😊😊', tokens: 1 };
        },
      },
      { now: () => 1000 },
    ),
    catalog = new CharacterCatalog(store);
  const c = catalog.publish('heesu', { ...heesu, style: { ...heesu.style, length: 'normal' } }),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'joy',
      occurredAt: 1000,
      direct: true,
      text: '오늘 완성해서 기뻐',
    });
  catalog.bind(engine.roomFor(e).id, 'heesu', c.revision);
  const r = store.get<import('../packages/core/src/ports.js').Room>('rooms', 'r')!;
  const seed = (fatigue: number) =>
    store.put('interaction_states', {
      id: stateKey(r),
      calm: 50,
      energy: 60,
      focus: 50,
      emotions: { ...emotionBaseline(), joy: 80, fatigue },
      updatedAt: 1000,
    });
  try {
    seed(10);
    await engine.receive(e);
    assert.match(inputs.at(-1)!.system, /"humor":"light context-appropriate"/);
    const serious = await engine.receive({
      ...e,
      eventId: 'serious',
      text: '그런데 오늘은 진지한 이야기를 하고 싶어',
    });
    assert.match(inputs.at(-1)!.system, /"humor":"none"/);
    assert.doesNotMatch(serious!.text, /ㅋㅋ|😊/);
    seed(80);
    await engine.receive({ ...e, eventId: 'tired', text: '일상 이야기' });
    assert.equal(inputs.at(-1)!.maxTokens, 160);
    store.put('settings', { id: 'room-style:r', value: { length: 'rich' } });
    await engine.receive({ ...e, eventId: 'explicit', text: '일상 이야기' });
    assert.ok(inputs.at(-1)!.maxTokens > 160);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
