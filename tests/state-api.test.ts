import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { emotionBaseline } from '../packages/core/src/emotions.js';
import { stateKey } from '../packages/core/src/state.js';
import type { Room } from '../packages/core/src/ports.js';
test('C109 state query/reset isolates rooms characters segments and temporary engines with scoped authorization', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = f.store
      .list<{ id: string; role: string }>('users')
      .find((u) => u.role === 'owner')!,
    group = (await f.request('/rooms', 'POST', { name: 'group', kind: 'group' })).body as Room,
    dm = (await f.request('/rooms', 'POST', { name: 'dm', kind: 'personal' })).body as Room,
    temp = (await f.request('/rooms', 'POST', { name: 'temp', kind: 'temporary' })).body as Room;
  const event = (r: Room, id: string) =>
    incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: owner.id,
      roomId: r.id,
      eventId: id,
      occurredAt: Date.now(),
      direct: true,
      text: '완성해서 기뻐',
    });
  await f.engine.receive(event(group, 'g'));
  const active = await f.request('/rooms/' + group.id + '/state');
  assert.ok(active.body.emotions.joy > emotionBaseline().joy);
  assert.deepEqual(
    (await f.request('/rooms/' + dm.id + '/state')).body.emotions,
    emotionBaseline(),
  );
  assert.equal('logicalEventId' in active.body, false);
  await f.request('/rooms/' + group.id + '/settings', 'PATCH', { characterId: 'dam' });
  assert.deepEqual(
    (await f.request('/rooms/' + group.id + '/state')).body.emotions,
    emotionBaseline(),
  );
  await f.request('/rooms/' + group.id + '/settings', 'PATCH', { characterId: 'heesu' });
  assert.deepEqual(
    (await f.request('/rooms/' + group.id + '/state')).body.emotions,
    emotionBaseline(),
  );
  await f.engine.receive(event(group, 'g-new-segment'));
  const member = f.auth.createUser('member', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(member.id).token;
  assert.equal(
    (await f.request('/rooms/' + group.id + '/state', 'GET', undefined, cookie)).status,
    404,
  );
  await f.request('/rooms/' + group.id + '/members', 'POST', { userId: member.id });
  assert.equal(
    (await f.request('/rooms/' + group.id + '/state/reset', 'POST', {}, cookie)).status,
    403,
  );
  assert.deepEqual(
    (await f.request('/rooms/' + group.id + '/state/reset', 'POST', {})).body.emotions,
    emotionBaseline(),
  );
  await f.engine.receive(event(temp, 't'));
  assert.ok(
    (await f.request('/rooms/' + temp.id + '/state')).body.emotions.joy > emotionBaseline().joy,
  );
  assert.equal(f.store.get('interaction_states', stateKey(temp)), undefined);
  assert.equal(
    f.store
      .list<{ id: string; roomId?: string }>('settings')
      .some((r) => r.id.startsWith('state-event:') && r.roomId === temp.id),
    false,
  );
  f.engine.clearTemporary(owner.id);
  await f.engine.drain();
  assert.deepEqual(
    (await f.request('/rooms/' + temp.id + '/state')).body.emotions,
    emotionBaseline(),
  );
  // An older state without room metadata is still removed with its room.
  f.store.put('interaction_states', {
    id: JSON.stringify([group.id, 'heesu', 'old']),
    calm: 90,
    energy: 60,
    focus: 50,
    updatedAt: 1,
  });
  await f.request('/rooms/' + group.id, 'DELETE');
  assert.equal(
    f.store
      .list<{ id: string; roomId?: string }>('settings')
      .some((r) => r.id.startsWith('state-event:') && r.roomId === group.id),
    false,
  );
  assert.equal(
    f.store
      .list('interaction_states')
      .some((r) => r.id === JSON.stringify([group.id, 'heesu', 'old'])),
    false,
  );
});
