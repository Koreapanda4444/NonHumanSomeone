import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C127 review pagination totals batch changes and search do not disclose other users candidates or partial writes', async (t) => {
  let now = Date.now();
  const f = await httpFixture(t, () => ({ now: () => now }));
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = f.store
      .list<{ id: string; role: string }>('users')
      .find((u) => u.role === 'owner')!,
    room = (await f.request('/rooms', 'POST', { name: 'review', kind: 'group' })).body as Room,
    other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    base = {
      ownerId: owner.id,
      scopeId: scopeFor(room),
      characterId: 'heesu',
      rating: 0,
      expiresAt: Date.now() + 86400000,
      status: 'candidate',
      text: '게임 기억',
      sourceIds: [],
      createdAt: Date.now(),
      pinned: false,
      kind: 'inference',
      keywords: ['게임'],
    };
  for (const id of ['one', 'two']) f.store.put('memories', { id, ...base });
  f.store.put('memories', { id: 'hidden', ...base, ownerId: other.id, text: 'PRIVATE_CANARY' });
  let result = await f.request('/rooms/' + room.id + '/memories/review?pageSize=1');
  assert.equal(result.body.total, 2);
  assert.equal(result.body.items.length, 1);
  assert.equal(JSON.stringify(result.body).includes('PRIVATE_CANARY'), false);
  assert.equal(
    (
      await f.request('/rooms/' + room.id + '/memories/review', 'POST', {
        ids: ['one', 'hidden'],
        action: 'approve',
      })
    ).status,
    400,
  );
  assert.equal(f.store.get<{ id: string; status: string }>('memories', 'one')!.status, 'candidate');
  assert.equal(
    (
      await f.request('/rooms/' + room.id + '/memories/review', 'POST', {
        ids: ['one', 'two'],
        action: 'approve',
      })
    ).status,
    200,
  );
  assert.equal(
    (await f.request('/rooms/' + room.id + '/memories/search', 'POST', { q: '게임' })).body.length,
    2,
  );
  await f.request('/rooms/' + room.id + '/memories/review', 'POST', {
    ids: ['one'],
    action: 'pin',
  });
  assert.equal(f.store.get<{ id: string; pinned: boolean }>('memories', 'one')!.pinned, true);
  assert.equal(
    (
      await f.request('/rooms/' + room.id + '/memories/review', 'POST', {
        ids: ['two'],
        action: 'expire',
        expiresAt: now + 1000,
      })
    ).status,
    200,
  );
  assert.equal((await f.request('/rooms/' + room.id + '/memories/review')).body.total, 2);
  now += 1001;
  result = await f.request('/rooms/' + room.id + '/memories/review');
  assert.equal(result.body.total, 1);
  assert.equal(
    (
      await f.request(
        '/rooms/' + room.id + '/memories/review',
        'GET',
        undefined,
        'nhs=' + f.auth.session(other.id).token,
      )
    ).status,
    404,
  );
});
