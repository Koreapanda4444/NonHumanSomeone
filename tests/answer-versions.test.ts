import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { SummaryService } from '../packages/core/src/summaries.js';
import type { Room } from '../packages/core/src/ports.js';
test('C159 active answer selection alone controls future context, invalidates dependent memory and never resends', async (t) => {
  let calls = 0,
    seen = '';
  const f = await httpFixture(t, undefined, {
    name: 'versions',
    async generate(input) {
      seen = JSON.stringify(input.messages);
      return {
        text:
          ++calls === 1
            ? '첫 번째 검증 답변.'
            : calls === 2
              ? '두 번째 대안 응답.'
              : '이후 일반 대답.',
        tokens: 1,
      };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    r = (await f.request('/rooms', 'POST', { name: 'versions' })).body as Room;
  const event = incomingSchema.parse({
    eventId: 'one',
    platform: 'web',
    accountId: 'local',
    roomId: r.id,
    senderId: actor,
    occurredAt: Date.now(),
    text: '고정 질문',
  });
  await f.engine.receive(event);
  const original = f.engine.turns(r.id).find((x) => x.role === 'assistant')!;
  await f.request('/turns/' + encodeURIComponent(original.id) + '/regenerate', 'POST', {
    clientRequestId: 'regenerate-version',
  });
  await f.engine.drain();
  let list = (await f.request('/turns/' + encodeURIComponent(original.id) + '/versions')).body;
  assert.equal(list.versions.length, 2);
  assert.notEqual(list.activeId, original.id);
  const second = f.engine.findTurn(list.activeId)!;
  const memory = new SummaryService(f.store).refresh(
    { actorId: actor, room: f.store.get<Room>('rooms', r.id)!, now: Date.now(), cap: 0 },
    true,
  )[0]!;
  assert.ok(memory.sourceIds.includes(second.id));
  const sent = f.store.list<any>('outbox').filter((x) => x.status === 'sent').length;
  assert.equal(
    (await f.request('/turns/' + encodeURIComponent(original.id) + '/versions', 'POST', {})).status,
    200,
  );
  assert.equal(calls, 2);
  assert.equal(f.store.list<any>('outbox').filter((x) => x.status === 'sent').length, sent);
  assert.equal(f.store.get<any>('summaries', memory.id)!.status, 'deleted');
  assert.equal(f.engine.findTurn(second.id)!.deleted, undefined);
  await f.engine.receive({ ...event, eventId: 'after-selection', text: '계속하자' });
  assert.ok(seen.includes('첫 번째 검증 답변'));
  assert.ok(!seen.includes('두 번째 대안 응답'));
  assert.equal((seen.match(/고정 질문/g) ?? []).length, 1);
  list = (await f.request('/turns/' + encodeURIComponent(original.id) + '/versions')).body;
  assert.equal(list.activeId, original.id);
  assert.equal(list.versions.length, 2);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  f.store.put('members', { id: 'other', roomId: r.id, userId: other.id, role: 'member' });
  assert.equal(
    (
      await f.request(
        '/turns/' + encodeURIComponent(second.id) + '/versions',
        'POST',
        {},
        'nhs=' + f.auth.session(other.id).token,
      )
    ).status,
    400,
  );
});
test('C159 version choice survives a catalog reconstruction and excludes regenerated source copies', async () => {
  const { SqliteRepository } = await import('../packages/storage/src/index.js'),
    { AnswerVersions } = await import('../packages/core/src/answer-versions.js'),
    { answerContext } = await import('../packages/core/src/answer-context.js');
  const store = new SqliteRepository();
  try {
    const room: Room = {
      id: 'r',
      name: 'versions',
      kind: 'personal',
      ownerId: 'a',
      platform: 'web',
      accountId: 'local',
      characterId: 'heesu',
      revision: 1,
      segment: 's',
      rating: 0,
      policyVersion: 1,
    };
    store.put('rooms', room);
    store.put('members', { id: 'm', roomId: 'r', userId: 'a', role: 'owner' });
    const base = {
      roomId: 'r',
      segment: 's',
      expiresAt: 10000,
      at: 1,
      rating: 0 as const,
      status: 'sent' as const,
      senderId: 'a',
      text: 'source',
      sourceEventId: 'e',
    };
    store.put('turns', { ...base, id: 'e:user', role: 'user', sequence: 2 });
    store.put('turns', {
      ...base,
      id: 'e:assistant',
      role: 'assistant',
      sequence: 3,
      text: 'first',
    });
    store.put('turns', {
      ...base,
      id: 'e2:user',
      role: 'user',
      sequence: 4,
      regeneratedFrom: 'e:assistant',
    });
    store.put('turns', {
      ...base,
      id: 'e2:assistant',
      sourceEventId: 'e2',
      role: 'assistant',
      sequence: 5,
      text: 'second',
      regeneratedFrom: 'e:assistant',
    });
    const selected = store.get<any>('turns', 'e:assistant')!;
    new AnswerVersions(store, () => 10).activate(room, 'a', selected, 0);
    assert.equal(
      new AnswerVersions(store, () => 10).list(room, selected, 0).activeId,
      'e:assistant',
    );
    assert.deepEqual(
      answerContext(store, store.list<any>('turns')).map((t) => t.id),
      ['e:user', 'e:assistant'],
    );
  } finally {
    store.close();
  }
});
test('C159 temporary active selection stays ephemeral and survives runtime settings refresh', async (t) => {
  let calls = 0,
    seen = '';
  const f = await httpFixture(t, undefined, {
    name: 'temp-versions',
    async generate(i) {
      seen = JSON.stringify(i.messages);
      return {
        text: ++calls === 1 ? '임시 첫 버전.' : calls === 2 ? '임시 두 번째.' : '후속 응답.',
        tokens: 1,
      };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    r = (await f.request('/rooms', 'POST', { name: 'temp', kind: 'temporary' })).body;
  const e = incomingSchema.parse({
    eventId: 'temp1',
    platform: 'web',
    accountId: 'local',
    roomId: r.id,
    senderId: actor,
    occurredAt: Date.now(),
    text: '임시 질문',
  });
  await f.engine.receive(e);
  const original = f.engine.turns(r.id).find((x) => x.role === 'assistant')!;
  await f.engine.receive({ ...e, eventId: 'temp2', regeneratedFrom: original.id });
  f.engine.answerVersions(original.id, actor, 0, true);
  await f.engine.receive({ ...e, eventId: 'temp3', text: '계속' });
  assert.ok(seen.includes('임시 첫 버전'));
  assert.ok(!seen.includes('임시 두 번째'));
  assert.equal(
    f.store.list<any>('settings').filter((x) => x.id.startsWith('answer-active:')).length,
    0,
  );
  assert.equal(f.store.list('turns').length, 0);
  f.engine.clearTemporary(actor);
  assert.deepEqual(f.engine.turns(r.id), []);
});
test('C158a switching versions preserves regeneration sources while deleting a source revokes every version', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    room = (await f.request('/rooms', 'POST', { name: 'version-source' })).body;
  await f.engine.receive(
    incomingSchema.parse({
      eventId: 'first',
      platform: 'web',
      accountId: 'local',
      roomId: room.id,
      senderId: actor,
      occurredAt: Date.now(),
      text: 'version question',
    }),
  );
  const first = f.engine.turns(room.id).find((x) => x.role === 'assistant')!,
    source = f.engine.turns(room.id).find((x) => x.role === 'user')!;
  await f.request('/turns/' + encodeURIComponent(first.id) + '/regenerate', 'POST', {
    clientRequestId: 'copy-version-two',
  });
  await f.engine.drain();
  const second = f.engine
    .turns(room.id)
    .filter((x) => x.role === 'assistant')
    .at(-1)!;
  await f.request('/turns/' + encodeURIComponent(first.id) + '/versions', 'POST', {});
  assert.equal(f.engine.findTurn(second.sourceEventId + ':user')!.deleted, undefined);
  assert.equal(
    (
      await f.request('/turns/' + encodeURIComponent(second.id) + '/regenerate', 'POST', {
        clientRequestId: 'copy-version-three',
      })
    ).status,
    202,
  );
  await f.engine.drain();
  assert.equal(
    f.engine.turns(room.id).filter((x) => x.role === 'assistant' && !x.deleted).length,
    3,
  );
  await f.request('/turns/' + encodeURIComponent(source.id), 'DELETE', {
    clientRequestId: 'delete-version-source',
  });
  assert.ok(f.engine.turns(room.id).every((x) => x.deleted && x.text === ''));
});
test('C159a participation context also excludes inactive answers and regenerated human-input copies', async () => {
  const { MemoryRepository } = await import('../packages/core/src/transient.js'),
    { participationContext } = await import('../packages/core/src/autonomy.js'),
    { heesu } = await import('../characters/heesu.js');
  const store = new MemoryRepository(),
    room: Room = {
      id: 'r',
      name: 'scoped',
      kind: 'group',
      ownerId: 'a',
      platform: 'web',
      accountId: 'local',
      characterId: 'heesu',
      revision: 1,
      segment: 's',
      rating: 0,
      policyVersion: 1,
    };
  store.put('rooms', room);
  store.put('members', { id: 'm', roomId: 'r', userId: 'a', role: 'owner' });
  const base = {
    roomId: 'r',
    segment: 's',
    expiresAt: 10000,
    rating: 0 as const,
    status: 'sent' as const,
    senderId: 'a',
    sourceEventId: 'e',
  };
  store.put('turns', {
    ...base,
    id: 'e:user',
    role: 'user',
    sequence: 2,
    text: '게임 구조 질문',
    at: 5,
  });
  store.put('turns', {
    ...base,
    id: 'e:assistant',
    role: 'assistant',
    sequence: 3,
    text: '활성 답변.',
    at: 10,
  });
  store.put('turns', {
    ...base,
    id: 'copy:user',
    role: 'user',
    sequence: 4,
    regeneratedFrom: 'e:assistant',
    text: '게임 구조 질문',
    at: 20,
  });
  store.put('turns', {
    ...base,
    id: 'copy:assistant',
    role: 'assistant',
    sequence: 5,
    regeneratedFrom: 'e:assistant',
    text: 'SECRET_INACTIVE_ANSWER',
    at: 25,
  });
  store.put('settings', { id: 'answer-active:e:assistant', roomId: 'r', activeId: 'e:assistant' });
  const event = incomingSchema.parse({
      eventId: 'next',
      platform: 'web',
      accountId: 'local',
      roomId: 'r',
      senderId: 'a',
      occurredAt: 100,
      text: '그건 어떻게 나눠?',
    }),
    context = participationContext(store, event, room, heesu, 100, 0);
  assert.deepEqual(
    context.history.map((t) => t.id),
    ['e:user', 'e:assistant'],
  );
  assert.equal(context.elapsedSinceHumanMs, 95);
  assert.equal(context.elapsedSinceBotMs, 90);
  assert.ok(!JSON.stringify(context).includes('SECRET_INACTIVE_ANSWER'));
});
