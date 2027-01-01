import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C155 navigation is personal, combines filters safely, sorts pins and disappears on revocation', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const a = (await f.request('/rooms', 'POST', { name: 'first', kind: 'group' })).body,
    b = (await f.request('/rooms', 'POST', { name: 'second' })).body;
  assert.equal(
    (await f.request(`/rooms/${a.id}/navigation`, 'PATCH', { pinned: true, archived: true }))
      .status,
    200,
  );
  let rows = (await f.request('/rooms')).body as any;
  assert.equal(rows[0].id, a.id);
  assert.equal(rows[0].archived, true);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(other.id).token;
  await f.request(`/rooms/${a.id}/members`, 'POST', { userId: other.id });
  rows = (await f.request('/rooms', 'GET', undefined, cookie)).body;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].pinned, false);
  assert.equal(rows[0].archived, false);
  await f.request(`/rooms/${a.id}/members/${other.id}`, 'DELETE');
  assert.equal((await f.request('/rooms', 'GET', undefined, cookie)).body.length, 0);
  assert.equal(
    (await f.request(`/rooms/${b.id}/navigation`, 'PATCH', { pinned: true }, cookie)).status,
    404,
  );
  const temp = (await f.request('/rooms', 'POST', { name: 'temporary', kind: 'temporary' })).body;
  await f.request(`/rooms/${temp.id}/navigation`, 'PATCH', { pinned: true });
  assert.equal(f.store.list<any>('settings').filter((x) => x.roomId === temp.id).length, 0);
});
