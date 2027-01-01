import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { scopeFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C158 edit replaces immutable source, invalidates derived data and next input, without another paid call', async (t) => {
  let calls = 0,
    seen = '';
  const f = await httpFixture(t, undefined, {
    name: 'spy',
    async generate(input) {
      calls++;
      seen = JSON.stringify(input.messages);
      return { text: '검증 응답.', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id;
  const room = (await f.request('/rooms', 'POST', { name: 'edits' })).body as Room;
  const e = incomingSchema.parse({
    eventId: 'source',
    platform: 'web',
    accountId: 'local',
    roomId: room.id,
    senderId: actor,
    occurredAt: Date.now(),
    text: 'OLD_CANARY',
  });
  await f.engine.receive(e);
  const original = f.engine.turns(room.id).find((t) => t.role === 'user')!;
  const memory = new MemoryService(f.store).propose(
    { actorId: actor, room, now: Date.now(), cap: 0 },
    'OLD_CANARY',
    [original.id],
    true,
  );
  f.store.put('settings', { id: 'memory-vector:' + memory.id, values: [1] });
  f.store.put('summaries', {
    ...memory,
    id: 'summary',
    summaryType: 'dialogue',
    status: 'approved',
    scopeId: scopeFor(room),
  });
  const path = '/turns/' + encodeURIComponent(original.id),
    body = { clientRequestId: 'edit-request', text: 'NEW_CANARY' };
  const edited = await f.request(path, 'PATCH', body);
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(calls, 1);
  assert.equal(edited.body.externalState, 'not_applicable');
  assert.equal(f.engine.findTurn(original.id)!.text, '');
  assert.equal(f.engine.findTurn(original.id)!.deleted, true);
  assert.equal(f.store.get<any>('memories', memory.id)!.status, 'deleted');
  assert.equal(f.store.get<any>('summaries', 'summary')!.status, 'deleted');
  assert.equal(f.store.get('settings', 'memory-vector:' + memory.id), undefined);
  assert.equal((await f.request(path, 'PATCH', body)).body.turnId, edited.body.turnId);
  assert.equal((await f.request(path, 'PATCH', { ...body, text: 'other' })).status, 400);
  await f.engine.receive({ ...e, eventId: 'next', text: '이어서 설명' });
  assert.ok(seen.includes('NEW_CANARY'));
  assert.ok(!seen.includes('OLD_CANARY'));
  const fresh = f.engine.findTurn(edited.body.turnId)!;
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  f.store.put('members', { id: 'other', roomId: room.id, userId: other.id, role: 'member' });
  assert.equal(
    (
      await f.request(
        '/turns/' + encodeURIComponent(fresh.id),
        'DELETE',
        { clientRequestId: 'delete-other' },
        'nhs=' + f.auth.session(other.id).token,
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await f.request('/turns/' + encodeURIComponent(fresh.id), 'DELETE', {
        clientRequestId: 'delete-self',
      })
    ).status,
    200,
  );
  assert.equal(f.engine.findTurn(fresh.id)!.text, '');
});
test('C158 external source edits are labelled local and do not send externally', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    r = (await f.request('/rooms', 'POST', { name: 'external' })).body;
  f.store.put<Room>('rooms', { ...(r as unknown as Room), platform: 'discord' });
  f.store.put('turns', {
    id: 'external-source',
    sourceEventId: 'external',
    roomId: r.id,
    role: 'user',
    senderId: 'remote-id',
    actorId: actor,
    text: 'before',
    sequence: 2,
    status: 'sent',
    rating: 0,
    segment: r.segment,
    at: Date.now(),
    expiresAt: Date.now() + 60000,
  });
  const result = await f.request('/turns/external-source', 'PATCH', {
    clientRequestId: 'local-change',
    text: 'after',
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.externalState, 'unverified');
  assert.equal(f.store.list('outbox').length, 0);
});
test('C158 deleting a source during generation prevents a late reply from reviving it', async (t) => {
  let start!: () => void, finish!: (x: { text: string; tokens: number }) => void;
  const started = new Promise<void>((r) => (start = r)),
    waiting = new Promise<{ text: string; tokens: number }>((r) => (finish = r));
  const f = await httpFixture(t, undefined, {
    name: 'deferred',
    async generate() {
      start();
      return waiting;
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    r = (await f.request('/rooms', 'POST', { name: 'late' })).body;
  const pending = f.engine.receive(
    incomingSchema.parse({
      eventId: 'late',
      platform: 'web',
      accountId: 'local',
      roomId: r.id,
      senderId: actor,
      occurredAt: Date.now(),
      text: 'delete during generation',
    }),
  );
  await started;
  const original = f.engine.turns(r.id).find((x) => x.role === 'user')!;
  assert.equal(
    (
      await f.request('/turns/' + encodeURIComponent(original.id), 'DELETE', {
        clientRequestId: 'delete-pending',
      })
    ).status,
    200,
  );
  finish({ text: 'late private reply', tokens: 1 });
  await pending;
  assert.ok(
    f.engine
      .turns(r.id)
      .filter((x) => x.role === 'assistant')
      .every((x) => x.deleted && x.text === ''),
  );
  assert.equal(f.store.list<any>('outbox').filter((x) => x.status === 'sent').length, 0);
});
test('C158a editing the original also redacts regenerated source copies and their durable incoming payloads', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    room = (await f.request('/rooms', 'POST', { name: 'regenerated-source' })).body;
  await f.engine.receive(
    incomingSchema.parse({
      eventId: 'original',
      platform: 'web',
      accountId: 'local',
      roomId: room.id,
      senderId: actor,
      occurredAt: Date.now(),
      text: 'OLD_REGENERATION_CANARY',
    }),
  );
  const original = f.engine.turns(room.id).find((x) => x.role === 'user')!,
    answer = f.engine.turns(room.id).find((x) => x.role === 'assistant')!;
  await f.request('/turns/' + encodeURIComponent(answer.id) + '/regenerate', 'POST', {
    clientRequestId: 'regeneration-copy',
  });
  await f.engine.drain();
  const copies = f.engine.turns(room.id).filter((x) => x.role === 'user' && x.regeneratedFrom);
  assert.equal(copies.length, 1);
  assert.equal(
    (
      await f.request('/turns/' + encodeURIComponent(original.id), 'PATCH', {
        clientRequestId: 'edit-with-copies',
        text: 'NEW_SOURCE',
      })
    ).status,
    200,
  );
  for (const copy of copies) {
    assert.equal(f.engine.findTurn(copy.id)!.deleted, true);
    assert.equal(f.engine.findTurn(copy.id)!.text, '');
    assert.equal(f.engine.sourceEvent(copy.sourceEventId)!.text, '');
  }
  assert.equal(
    (await f.request(`/rooms/${room.id}/messages/search?q=OLD_REGENERATION_CANARY`)).body.total,
    0,
  );
});
