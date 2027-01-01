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
test('C164 memory merge undo dated correction and emotion controls preserve own scopes through HTTP', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    r = (await f.request('/rooms', 'POST', { name: 'review', kind: 'group' })).body;
  const { incomingSchema } = await import('../packages/core/src/types.js');
  await f.engine.receive(
    incomingSchema.parse({
      eventId: 'ui-source',
      platform: 'web',
      accountId: 'local',
      roomId: r.id,
      senderId: actor,
      occurredAt: Date.now(),
      text: '나는 별숲 게임을 만들고 있어',
    }),
  );
  const source = f.engine.turns(r.id).find((x) => x.role === 'user')!;
  const one = (
      await f.request('/memories', 'POST', {
        roomId: r.id,
        text: '별숲 게임 제작',
        sourceIds: [source.id],
        explicit: false,
        memoryType: 'event',
      })
    ).body,
    two = (
      await f.request('/memories', 'POST', {
        roomId: r.id,
        text: '별숲 게임 제작 중',
        sourceIds: [source.id],
        explicit: false,
        memoryType: 'event',
      })
    ).body;
  await f.request(`/rooms/${r.id}/memories/review`, 'POST', {
    ids: [one.id, two.id],
    action: 'approve',
  });
  const merged = (
    await f.request('/memories/merge', 'POST', {
      roomId: r.id,
      ids: [one.id, two.id],
      primaryId: one.id,
    })
  ).body;
  assert.equal((await f.request(`/rooms/${r.id}/memories/review?type=event`)).body.total, 1);
  assert.equal(
    (await f.request(`/memories/${merged.id}/unmerge`, 'POST', { roomId: r.id })).body.length,
    2,
  );
  const now = Date.now(),
    future = now + 86400000,
    dated = await f.request(`/memories/${one.id}`, 'PATCH', {
      roomId: r.id,
      operation: 'replace',
      text: '새별숲 제작',
      validFrom: future,
    });
  assert.equal(dated.status, 200);
  assert.equal(dated.body.validFrom, future);
  assert.equal(f.store.get<any>('memories', one.id).validUntil, future);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(other.id).token;
  await f.request(`/rooms/${r.id}/members`, 'POST', { userId: other.id });
  assert.equal(
    (
      await f.request(
        `/memories/${dated.body.id}`,
        'PATCH',
        { roomId: r.id, importance: 100 },
        cookie,
      )
    ).status,
    400,
  );
  assert.equal((await f.request(`/rooms/${r.id}/state/reset`, 'POST', {}, cookie)).status, 403);
  const dm = (await f.request('/rooms', 'POST', { name: 'PRIVATE_DM' }, cookie)).body;
  assert.equal((await f.request(`/rooms/${dm.id}/state`)).status, 404);
  assert.equal((await f.request(`/rooms/${dm.id}/memories/review`)).status, 404);
});
test('C164 correcting a merged memory creates a new source without offering an invalid merge undo', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    r = (await f.request('/rooms', 'POST', { name: 'merge-correction' })).body;
  const { incomingSchema } = await import('../packages/core/src/types.js');
  await f.engine.receive(
    incomingSchema.parse({
      eventId: 'merge-source',
      platform: 'web',
      accountId: 'local',
      roomId: r.id,
      senderId: actor,
      occurredAt: Date.now(),
      text: '프로젝트는 별숲이야',
    }),
  );
  const source = f.engine.turns(r.id).find((x) => x.role === 'user')!,
    ids: string[] = [];
  for (let i = 0; i < 2; i++)
    ids.push(
      (
        await f.request('/memories', 'POST', {
          roomId: r.id,
          text: '별숲 프로젝트',
          sourceIds: [source.id],
          explicit: true,
        })
      ).body.id,
    );
  const merged = (
      await f.request('/memories/merge', 'POST', { roomId: r.id, ids, primaryId: ids[0] })
    ).body,
    next = (
      await f.request(`/memories/${merged.id}`, 'PATCH', { roomId: r.id, text: '새별숲 프로젝트' })
    ).body;
  assert.equal(next.mergedFrom, undefined);
  assert.equal(
    (await f.request(`/memories/${next.id}/unmerge`, 'POST', { roomId: r.id })).status,
    400,
  );
});
