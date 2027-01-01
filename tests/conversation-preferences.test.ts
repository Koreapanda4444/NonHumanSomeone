import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ConversationPreferences } from '../packages/core/src/conversation-preferences.js';
import type { Room } from '../packages/core/src/ports.js';
import { httpFixture } from './http-helper.js';
const room: Room = {
  id: 'r',
  name: 'same',
  ownerId: 'a',
  kind: 'group',
  platform: 'web',
  accountId: 'local',
  characterId: 'heesu',
  revision: 1,
  segment: 's',
  policyVersion: 1,
  rating: 0,
};
test('C111 preferences use actor character and room identities, not repeated display names', () => {
  const store = new SqliteRepository(),
    prefs = new ConversationPreferences(store);
  try {
    store.put('users', { id: 'a', name: '동명이인' });
    store.put('users', { id: 'b', name: '동명이인' });
    prefs.set('a', room, { address: '테스터', speech: 'polite', jokes: false, length: 'short' });
    assert.deepEqual(prefs.read('b', room), {});
    assert.deepEqual(prefs.read('a', { ...room, characterId: 'dam' }), {});
    assert.deepEqual(prefs.read('a', { ...room, id: 'another' }), {});
    prefs.set('a', room, { address: '비공개' }, 'private');
    assert.equal(prefs.snapshot('a', room).room.address, '테스터');
    assert.equal(prefs.snapshot('a', room).private.address, '비공개');
    assert.throws(() => prefs.set('a', room, { actorId: 'b' }));
    prefs.clear('a', room);
    assert.deepEqual(prefs.read('a', room), {});
    assert.equal(prefs.read('a', room, 'private').address, '비공개');
  } finally {
    store.close();
  }
});
test('C111 preference API only writes the authenticated member', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const r = (await f.request('/rooms', 'POST', { name: 'preferences', kind: 'group' })).body;
  assert.equal(
    (
      await f.request('/rooms/' + r.id + '/conversation/preference', 'PATCH', {
        value: { address: '테스터' },
        actorId: 'b',
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await f.request('/rooms/' + r.id + '/conversation/preference', 'PATCH', {
        value: { speech: 'polite' },
      })
    ).status,
    200,
  );
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(other.id).token;
  assert.equal(
    (await f.request('/rooms/' + r.id + '/conversation/preference', 'GET', undefined, cookie))
      .status,
    404,
  );
});
test('C112 generation applies current then scoped then private then room/character style without public leakage', async () => {
  const { Engine } = await import('../packages/core/src/engine.js'),
    { incomingSchema } = await import('../packages/core/src/types.js');
  const store = new SqliteRepository();
  let seen = '';
  const engine = new Engine(store, {
    name: 'spy',
    generate: async (input) => {
      seen = input.system;
      return { text: '응답.', tokens: 1 };
    },
  });
  const event = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'a',
      roomId: 'personal',
      eventId: 'one',
      occurredAt: Date.now(),
      text: '인사',
    }),
    r = engine.roomFor(event),
    prefs = new ConversationPreferences(store);
  const style = () => JSON.parse(seen.match(/^Style: (.*)$/m)![1]!);
  try {
    prefs.set('a', r, { address: 'PRIVATE_CANARY', speech: 'polite', length: 'rich' }, 'private');
    await engine.receive(event);
    assert.equal(style().address, 'PRIVATE_CANARY');
    prefs.set('a', r, { length: 'short', jokes: false });
    await engine.receive({ ...event, eventId: 'two', conversation: { length: 'normal' } });
    assert.equal(style().length, 'normal');
    assert.match(seen, /no jokes/);
    store.put('rooms', { ...r, kind: 'group' });
    await engine.receive({ ...event, eventId: 'group' });
    assert.doesNotMatch(seen, /PRIVATE_CANARY/);
    assert.equal(style().length, 'short');
    prefs.clear('a', r);
    await engine.receive({ ...event, eventId: 'reset' });
    assert.equal(style().speech, 'casual');
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C116 changing a current actor preference cancels an already-generating reply; another actor change does not', async () => {
  const { Engine } = await import('../packages/core/src/engine.js'),
    { incomingSchema } = await import('../packages/core/src/types.js');
  const store = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    sends = 0;
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r)),
    engine = new Engine(store, {
      name: 'held',
      generate: async () => {
        entered();
        await gate;
        return { text: 'old answer.', tokens: 1 };
      },
    }),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'a',
      roomId: 'r',
      eventId: 'one',
      occurredAt: Date.now(),
      text: '설명해줘',
    }),
    room = engine.roomFor(e),
    prefs = new ConversationPreferences(store);
  try {
    const work = engine.receive(e, async () => {
      sends++;
    });
    await ready;
    prefs.set('b', room, { address: 'another' });
    assert.equal(
      engine.deliveryAllowed(
        engine.findTurn(JSON.stringify(['web', 'local', 'one']) + ':assistant')!,
      ),
      true,
    );
    prefs.set('a', room, { speech: 'polite' });
    release();
    assert.equal((await work)!.status, 'cancelled');
    assert.equal(sends, 0);
  } finally {
    release();
    await engine.shutdown();
    store.close();
  }
});
