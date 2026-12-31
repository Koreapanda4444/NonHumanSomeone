import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C65 explicitly permitted same-speaker continuation reaches the engine without granting ordinary or other-target messages', async () => {
  const store = new SqliteRepository(),
    model = new MockProvider();
  let now = 1000;
  const engine = new Engine(store, model, { now: () => now });
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'g:c',
    guildId: 'g',
    senderId: 'u',
    eventId: 'start',
    occurredAt: now,
    direct: false,
    mentioned: true,
    text: '컴퓨터 구성 알려줘',
  });
  const room = engine.roomFor(event);
  store.put('settings', { id: 'room-behavior:' + room.id, participation: true });
  try {
    assert.equal((await engine.receive(event))?.status, 'sent');
    now += 1000;
    assert.equal(
      (
        await engine.receive({
          ...event,
          eventId: 'followup',
          mentioned: false,
          text: '그건 얼마야?',
        })
      )?.status,
      'sent',
    );
    assert.equal(model.calls, 2);
    await engine.receive({
      ...event,
      eventId: 'other',
      mentioned: false,
      otherTarget: true,
      text: '그건 얼마야?',
      replyTo: 'human',
    });
    assert.equal(model.calls, 2);
    await engine.receive({ ...event, eventId: 'name', mentioned: false, text: '희수야' });
    assert.equal(model.calls, 2);
    store.put('settings', { id: 'room-behavior:' + room.id, participation: false });
    await engine.receive({
      ...event,
      eventId: 'disabled',
      mentioned: false,
      text: '그럼 다른 방법은?',
    });
    assert.equal(model.calls, 2);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
