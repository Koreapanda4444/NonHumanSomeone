import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
test('C73 conversation boundaries timing inheritance explicit end mode change character switch and restart clear transient participation', async () => {
  const store = new SqliteRepository(),
    model = new MockProvider();
  let now = 1000;
  const engine = new Engine(store, model, { now: () => now });
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    guildId: 'g',
    roomId: 'g:c',
    senderId: 'u',
    eventId: 'start',
    occurredAt: now,
    direct: false,
    mentioned: true,
    text: '게임 구조 질문',
  });
  const room = engine.roomFor(event),
    modes = new ParticipationModes(store);
  modes.setRoom(room, 'CONVERSATION');
  modes.setWindow(room, 1000);
  const current = () => store.get<typeof room>('rooms', room.id)!;
  const follow = () => ({
    ...event,
    eventId: 'follow',
    occurredAt: now,
    mentioned: false,
    text: '그건 얼마야?',
  });
  let id = 0;
  const begin = () => engine.receive({ ...event, eventId: 'start-' + ++id, occurredAt: now });
  const pending = () =>
    store.list('interaction_states').filter((x) => x.id.startsWith('conversation:'));
  try {
    await begin();
    now = 1999;
    assert.equal(
      engine.conversations.allows(follow(), current(), heesu, now, modes.window(room).windowMs),
      true,
    );
    now = 2000;
    assert.equal(
      engine.conversations.allows(follow(), current(), heesu, now, modes.window(room).windowMs),
      false,
    );
    assert.equal(pending().length, 0);
    now = 3000;
    await begin();
    await engine.receive({ ...follow(), eventId: 'end', text: '여기까지' });
    assert.equal(pending().length, 0);
    await begin();
    modes.setRoom(current(), 'MENTION');
    assert.equal(pending().length, 0);
    modes.setRoom(current(), 'CONVERSATION');
    await begin();
    new CharacterCatalog(store).create({ ...heesu, id: 'other', name: '합성 대조' });
    new CharacterCatalog(store).bind(room.id, 'other');
    assert.equal(pending().length, 0);
    new CharacterCatalog(store).bind(room.id, 'heesu');
    await begin();
    assert.equal(pending().length, 1);
    await engine.shutdown();
    assert.equal(pending().length, 0);
    store.put('interaction_states', { id: 'conversation:stale', roomId: room.id });
    const restarted = new Engine(store, new MockProvider());
    assert.equal(pending().length, 0);
    await restarted.shutdown();
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C73 a slow bot answer and regeneration never renew the last human interaction time', async () => {
  const store = new SqliteRepository();
  let now = 1000;
  const engine = new Engine(
    store,
    {
      name: 'slow',
      generate: async () => {
        now += 5000;
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => now },
  );
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    guildId: 'g',
    roomId: 'g:c',
    senderId: 'u',
    eventId: 'start',
    occurredAt: 1000,
    direct: false,
    mentioned: true,
    text: '게임 구조 질문',
  });
  const room = engine.roomFor(event),
    modes = new ParticipationModes(store);
  modes.setRoom(room, 'CONVERSATION');
  modes.setWindow(room, 600000);
  try {
    const first = await engine.receive(event);
    assert.equal(first?.status, 'sent');
    const state = store
      .list<{ id: string; lastHumanAt: number }>('interaction_states')
      .find((x) => x.id.startsWith('conversation:'))!;
    assert.equal(state.lastHumanAt, 1000);
    await engine.receive({
      ...event,
      eventId: 'regenerated',
      occurredAt: now,
      regeneratedFrom: first!.id,
    });
    assert.equal(store.get<typeof state>('interaction_states', state.id)?.lastHumanAt, 1000);
    now = 601000;
    assert.equal(
      engine.conversations.allows(
        { ...event, mentioned: false, text: '그건 얼마야?' },
        store.get<typeof room>('rooms', room.id)!,
        heesu,
        now,
        600000,
      ),
      false,
    );
  } finally {
    await engine.shutdown();
    store.close();
  }
});
