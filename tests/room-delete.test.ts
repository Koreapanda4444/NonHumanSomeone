import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C40 deleting an owned room removes dependent data and records restore tombstones', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const r = (await f.request('/rooms', 'POST', { name: 'delete me', kind: 'group' })).body;
  await f.request(`/rooms/${r.id}/messages`, 'POST', {
    clientRequestId: 'e',
    text: 'PRIVATE_CANARY',
  });
  await f.engine.inbox.queue.drain();
  assert.equal((await f.request(`/rooms/${r.id}`, 'DELETE')).status, 200);
  assert.equal(f.store.list('turns').length, 0);
  assert.equal(f.store.list('inbox').length, 0);
  assert.ok(f.store.list('tombstones').length > 0);
  assert.equal((await f.request(`/rooms/${r.id}/messages`)).status, 404);
});
