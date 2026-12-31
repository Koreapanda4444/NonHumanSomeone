import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, type Turn } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { participationContext, type ParticipationContext } from '../packages/core/src/autonomy.js';
import { heesu } from '../characters/heesu.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
test('C76 participation context contains only current authorized room segment valid rating and bounded recent input', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider(), { now: () => 100000 });
  const event = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      roomId: 'g:c',
      guildId: 'g',
      senderId: 'u',
      eventId: 'current',
      occurredAt: 100000,
      direct: false,
      text: '게임 관련 질문',
    }),
    room = engine.roomFor(event);
  const source: Turn = {
    id: 'valid',
    role: 'user',
    senderId: 'u',
    actorId: room.ownerId,
    roomId: room.id,
    segment: room.segment,
    text: '게임 개발',
    at: 99000,
    expiresAt: 200000,
    rating: 0,
    status: 'sent',
    sequence: 2,
    sourceEventId: 'old',
  };
  store.put('turns', source);
  store.put('turns', {
    ...source,
    id: 'bot',
    role: 'assistant',
    senderId: 'heesu',
    text: '응답',
    at: 99500,
    sequence: 3,
  });
  store.put('turns', {
    ...source,
    id: 'expired',
    text: 'EXPIRED_PRIVATE',
    sequence: 4,
    expiresAt: 99999,
  });
  store.put('turns', {
    ...source,
    id: 'segment',
    text: 'OTHER_SEGMENT_PRIVATE',
    sequence: 5,
    segment: 'other',
  });
  store.put('turns', {
    ...source,
    id: 'rating',
    text: 'HIGH_RATING_PRIVATE',
    sequence: 6,
    rating: 17,
  });
  store.put('turns', {
    ...source,
    id: 'other-room',
    text: 'OTHER_DM_PRIVATE',
    sequence: 2,
    roomId: 'other',
  });
  try {
    const context = participationContext(store, event, room, heesu, 100000, 0);
    assert.equal(context.history.length, 2);
    assert.equal(context.elapsedSinceHumanMs, 1000);
    assert.equal(context.elapsedSinceBotMs, 500);
    assert.equal(context.humanMessagesPerMinute, 1);
    assert.ok(context.topicTerms.includes('@게임'));
    assert.doesNotMatch(JSON.stringify(context), /PRIVATE/);
    assert.throws(() =>
      participationContext(store, { ...event, senderId: 'stranger' }, room, heesu, 100000, 0),
    );
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C76 actual AUTO evaluator receives scoped context and speaker metadata through the common engine', async () => {
  const store = new SqliteRepository();
  let observed: ParticipationContext | undefined;
  const engine = new Engine(
    store,
    new MockProvider(),
    { now: () => 1000 },
    {
      autonomy: {
        evaluate: (input) => {
          observed = input.context;
          return { action: 'ignore', reasonCode: 'inspected' };
        },
      },
    },
  );
  const event = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:c',
      senderId: 'u',
      eventId: 'current',
      occurredAt: 1000,
      direct: false,
      text: '희수 게임 질문',
    }),
    room = engine.roomFor(event);
  new ParticipationModes(store).setRoom(room, 'AUTO');
  try {
    await engine.receive(event);
    assert.equal(observed?.scope.roomId, room.id);
    assert.equal(observed?.speakerId, room.ownerId);
    assert.ok(!observed?.currentTerms.includes('희수'));
  } finally {
    await engine.shutdown();
    store.close();
  }
});
