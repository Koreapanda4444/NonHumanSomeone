import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C30 feature APIs isolate memory approval character editing and schedule ownership', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const room = (await f.request('/rooms', 'POST', { name: 'room' })).body;
  await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'source',
    text: '게임 이름은 별숲',
  });
  await f.engine.inbox.queue.drain();
  const source = f.engine.turns(String(room.id)).find((x) => x.role === 'user')!;
  const m = (
    await f.request('/memories', 'POST', {
      roomId: room.id,
      text: '게임 이름 별숲',
      sourceIds: [source.id],
    })
  ).body;
  assert.equal(m.status, 'candidate');
  assert.equal(
    (await f.request(`/memories/${m.id}`, 'PATCH', { roomId: room.id, approve: true })).body.status,
    'approved',
  );
  const before = f.store.list('turns').length;
  await f.request('/characters/heesu/preview', 'POST', { text: '안녕' });
  assert.equal(f.store.list('turns').length, before);
  assert.equal(
    (
      await f.request('/schedules', 'POST', {
        roomId: room.id,
        dueAt: Date.now() + 60000,
        timezone: 'Asia/Seoul',
        text: 'remind',
        consent: true,
      })
    ).status,
    201,
  );
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    token = f.auth.session(other.id).token;
  assert.equal(
    (await f.request(`/memories?roomId=${room.id}`, 'GET', undefined, 'nhs=' + token)).status,
    404,
  );
  assert.equal((await f.request('/characters', 'POST', {}, 'nhs=' + token)).status, 403);
});
