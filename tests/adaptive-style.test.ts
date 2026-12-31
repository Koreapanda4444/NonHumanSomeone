import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C97 greetings and detail requests adapt length while explicit length address and politeness remain authoritative', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  const engine = new Engine(store, {
    name: 'spy',
    generate: async (i) => {
      inputs.push(i);
      return { text: '완결된 응답.', tokens: 1 };
    },
  });
  const event = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    senderId: 'u',
    roomId: 'r',
    eventId: 'greeting',
    occurredAt: Date.now(),
    direct: true,
    text: '안녕',
  });
  const room = engine.roomFor(event);
  const style = () => JSON.parse(inputs.at(-1)!.system.match(/^Style: (.*)$/m)![1]!);
  try {
    await engine.receive(event);
    assert.equal(style().length, 'short');
    const shortBudget = inputs.at(-1)!.maxTokens;
    await engine.receive({
      ...event,
      eventId: 'detail',
      text: '게임 구조를 단계별로 자세히 설명해줘',
    });
    assert.equal(style().length, 'rich');
    assert.ok(inputs.at(-1)!.maxTokens > shortBudget);
    store.put('settings', {
      id: 'room-style:' + room.id,
      value: { length: 'short', address: '테스터', speech: 'polite' },
    });
    await engine.receive({ ...event, eventId: 'explicit', text: '게임 구조를 자세히 설명해줘' });
    assert.deepEqual(style(), {
      speech: 'polite',
      length: 'short',
      emoji: 15,
      address: '테스터',
      relation: 'same',
    });
    assert.equal(inputs.at(-1)!.maxTokens, shortBudget);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
