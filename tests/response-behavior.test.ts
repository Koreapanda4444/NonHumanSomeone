import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
test('C80 all six response behaviors reach the real generation and delivery paths without extra calls for reactions', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  let next = 0,
    reactions = 0,
    sends = 0;
  const engine = new Engine(
    store,
    {
      name: 'spy',
      generate: async (input) => {
        inputs.push(input);
        return { text: '검증된 응답.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const make = (roomId: string, text: string, mentioned = false) =>
    incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId,
      senderId: 'u',
      eventId: String(++next),
      occurredAt: 1000,
      direct: false,
      mentioned,
      text,
    });
  const ask = async (roomId: string, text: string, mentioned = false) => {
    const event = make(roomId, text, mentioned);
    const room = engine.roomFor(event);
    if (new ParticipationModes(store).resolve(room).mode === 'LEGACY')
      new ParticipationModes(store).setRoom(room, 'AUTO');
    return engine.receive(event, async (value) => {
      if (value === '👍') reactions++;
      else sends++;
      return 'remote';
    });
  };
  try {
    assert.equal((await ask('g:c', '게임 구조 알려줘', true))?.behavior, 'REPLY');
    assert.equal((await ask('g:c', '그건 얼마야?'))?.behavior, 'FOLLOW_UP');
    const before = inputs.length;
    assert.equal((await ask('g:c', '고마워'))?.behavior, 'REACT');
    assert.equal(inputs.length, before);
    assert.equal(reactions, 1);
    assert.equal((await ask('g:short', '게임 이야기'))?.behavior, 'SHORT_REPLY');
    assert.equal(inputs.at(-1)?.maxTokens, 160);
    assert.match(inputs.at(-1)!.system, /Response behavior: SHORT_REPLY/);
    store.put('settings', {
      id: 'room-style:' + engine.roomFor(make('g:join', 'seed')).id,
      value: { length: 'rich' },
    });
    assert.equal((await ask('g:join', '게임 구조는 어떻게 해?'))?.behavior, 'JOIN');
    assert.match(inputs.at(-1)!.system, /Response behavior: JOIN/);
    assert.equal(await ask('g:ignore', '빨래를 해야겠다'), undefined);
    assert.equal(inputs.length, 4);
    assert.equal(sends, 4);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
