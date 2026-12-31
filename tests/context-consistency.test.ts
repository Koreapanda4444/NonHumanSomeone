import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C100 two same-display-name actors retain distinct fact provenance and superseded content is absent from generation', async () => {
  const store = new SqliteRepository(),
    inputs: ModelInput[] = [];
  const engine = new Engine(store, {
    name: 'spy',
    generate: async (i) => {
      inputs.push(i);
      return { text: '근거를 확인했어.', tokens: 1 };
    },
  });
  const event = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    senderId: 'a',
    roomId: 'group',
    eventId: 'a',
    occurredAt: Date.now(),
    direct: true,
    text: '내 게임 이름은 OLD_FACT_CANARY',
  });
  let room = engine.roomFor(event);
  room = { ...room, kind: 'group' };
  store.put('rooms', room);
  store.put('members', { id: 'b', roomId: room.id, userId: 'b', role: 'member' });
  try {
    const source = await engine.receive(event);
    const memories = new MemoryService(store),
      ctx = { actorId: 'a', room, now: Date.now(), cap: 0 as const };
    const m = memories.propose(
      ctx,
      '내 게임 이름은 OLD_FACT_CANARY',
      [source!.sourceEventId + ':user'],
      true,
    );
    memories.correct(ctx, m.id, '내 게임 이름은 NEW_FACT_CANARY');
    await engine.receive({ ...event, eventId: 'b', senderId: 'b', text: '게임 이름이 뭐였지?' });
    const input = inputs.at(-1)!;
    assert.doesNotMatch(JSON.stringify(input), /OLD_FACT_CANARY/);
    assert.match(JSON.stringify(input), /NEW_FACT_CANARY/);
    const fact = input.messages.find((m) => m.content.includes('approved memory reference'))!;
    assert.match(fact.content, /"statedByActorId":"a"/);
    assert.equal(input.messages.at(-1)!.senderId, 'b');
    assert.match(input.system, /Earlier self-references belong to that speaker/);
    assert.match(input.system, /Current actor="b"/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
