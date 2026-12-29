import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C29 authenticated HTTP rooms messages and replay isolate users and request IDs', async (t) => {
  const f = await httpFixture(t);
  assert.equal((await f.request('/rooms')).status, 401);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const room = (await f.request('/rooms', 'POST', { name: 'private' })).body;
  await f.request(`/rooms/${room.id}/messages`, 'POST', { clientRequestId: 'one', text: 'hello' });
  await f.engine.inbox.queue.drain();
  await f.request(`/rooms/${room.id}/messages`, 'POST', { clientRequestId: 'one', text: 'hello' });
  await f.engine.inbox.queue.drain();
  const messages = (await f.request(`/rooms/${room.id}/messages`)).body as any;
  assert.equal(messages.length, 2);
  assert.ok(f.engine.progress.since(String(room.id), 0).length >= 3);
  const outsider = f.auth.createUser('outsider', 'synthetic-passphrase', 'member');
  const token = f.auth.session(outsider.id).token;
  assert.equal(
    (await f.request(`/rooms/${room.id}/messages`, 'GET', undefined, 'nhs=' + token)).status,
    404,
  );
  assert.equal(
    ((await f.request('/rooms', 'GET', undefined, 'nhs=' + token)).body as any).length,
    0,
  );
});
