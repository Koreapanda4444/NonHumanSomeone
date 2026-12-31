import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { participationContext } from '../packages/core/src/autonomy.js';
import { scoreParticipation } from '../packages/core/src/local-autonomy.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
import { heesu } from '../characters/heesu.js';
test('C79 local interest initiative continuity density and recency scores are reproducible and never reward name mentions', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider(), { now: () => 1000 });
  const event = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:c',
      senderId: 'u',
      eventId: 'seed',
      occurredAt: 1000,
      direct: false,
      text: '게임 구조는 어떻게 해?',
    }),
    room = engine.roomFor(event);
  try {
    const input = {
      event,
      room,
      character: heesu,
      now: 1000,
      context: participationContext(store, event, room, heesu, 1000, 0),
    };
    const first = scoreParticipation(input);
    assert.deepEqual(scoreParticipation(structuredClone(input)), first);
    assert.equal(first.decision.action, 'reply');
    assert.equal(
      scoreParticipation({ ...input, context: { ...input.context, humanMessagesPerMinute: 20 } })
        .decision.action,
      'ignore',
    );
    assert.ok(
      scoreParticipation({
        ...input,
        character: { ...heesu, traits: { ...heesu.traits, initiative: 100 } },
      }).score >
        scoreParticipation({
          ...input,
          character: { ...heesu, traits: { ...heesu.traits, initiative: 0 } },
        }).score,
    );
    const name = { ...event, text: '희수야' };
    assert.equal(
      scoreParticipation({
        ...input,
        event: name,
        context: participationContext(store, name, room, heesu, 1000, 0),
      }).score,
      0,
    );
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C79 explicit AUTO invokes only local judgment until a relevant allowed reply is selected', async () => {
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider, { now: () => 1000 });
  const event = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:c',
      senderId: 'u',
      eventId: 'seed',
      occurredAt: 1000,
      direct: false,
      text: '게임 구조는 어떻게 해?',
    }),
    room = engine.roomFor(event),
    modes = new ParticipationModes(store);
  try {
    modes.setRoom(room, 'OFF');
    await engine.receive({ ...event, eventId: 'off', mentioned: true });
    assert.equal(provider.calls, 0);
    modes.setRoom(room, 'AUTO');
    await engine.receive({ ...event, eventId: 'unrelated', text: '내일 세탁해야겠다' });
    await engine.receive({ ...event, eventId: 'name', text: '희수야' });
    assert.equal(provider.calls, 0);
    assert.equal((await engine.receive({ ...event, eventId: 'relevant' }))?.status, 'sent');
    assert.equal(provider.calls, 1);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
