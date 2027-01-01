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
