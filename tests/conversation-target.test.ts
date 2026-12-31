import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
test('C77 structured human recipients and adjacent human question answers suppress AUTO without losing direct bot questions', async () => {
  const store = new SqliteRepository(),
    provider = new MockProvider();
  let evaluations = 0;
  const engine = new Engine(
    store,
    provider,
    { now: () => 1000 },
    {
      autonomy: {
        evaluate: () => {
          evaluations++;
          return { action: 'reply', reasonCode: 'synthetic_open_join' };
        },
      },
    },
  );
  const event = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:c',
      senderId: 'a',
      eventId: 'ask-human',
      occurredAt: 1000,
      direct: false,
      text: '점심 어디서 먹을까?',
      mentionTargets: ['b'],
    }),
    room = engine.roomFor(event);
  new ParticipationModes(store).setRoom(room, 'AUTO');
  try {
    await engine.receive(event);
    await engine.receive({
      ...event,
      eventId: 'human-answer',
      senderId: 'b',
      text: '식당에서 먹자',
      mentionTargets: [],
    });
    assert.equal(evaluations, 0);
    assert.equal(provider.calls, 0);
    await engine.receive({
      ...event,
      eventId: 'ask-bot',
      senderId: 'b',
      text: '봇에게 묻는 질문',
      mentionTargets: ['bot'],
    });
    assert.equal(evaluations, 0);
    assert.equal(provider.calls, 1);
    await engine.receive({
      ...event,
      eventId: 'reply-human',
      senderId: 'b',
      text: '너한테 묻는 거야',
      mentionTargets: [],
      replyTo: 'human',
      replyAuthorId: 'a',
    });
    assert.equal(evaluations, 0);
    assert.equal(provider.calls, 1);
    await engine.receive({
      ...event,
      eventId: 'explicit-bot',
      senderId: 'b',
      text: '봇도 답해줘',
      mentionTargets: ['bot'],
      replyTo: 'human',
      replyAuthorId: 'a',
    });
    assert.equal(provider.calls, 2);
    await engine.receive({
      ...event,
      eventId: 'open-topic',
      senderId: 'c',
      text: '새 게임 이야기',
      mentionTargets: [],
    });
    assert.equal(evaluations, 1);
    assert.equal(provider.calls, 3);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
