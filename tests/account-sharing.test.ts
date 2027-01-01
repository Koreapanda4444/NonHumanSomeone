import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { Links } from '../packages/core/src/links.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { ModelRequests } from '../packages/core/src/model-requests.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { actorFor } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
import type { Turn } from '../packages/core/src/engine.js';
const setup = async (f: Awaited<ReturnType<typeof httpFixture>>) => {
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  return f.store.list<{ id: string }>('users')[0]!.id;
};
test('C175 sharing API identifies exact account and direction, links grant zero, shows only owned authorized facts, and revokes unavailable facts', async (t) => {
  const f = await httpFixture(t),
    actor = await setup(f),
    room = (await f.request('/rooms', 'POST', { name: 'memory source' })).body as Room;
  const event = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: room.id,
    senderId: actor,
    eventId: 'source',
    occurredAt: Date.now(),
    text: '게임 이름 공유',
  });
  await f.engine.receive(event);
  const memory = new MemoryService(f.store).propose(
    { actorId: actor, room, now: Date.now(), cap: 0 },
    '선택할 게임 기억',
    ['["web","local","source"]:user'],
    true,
    ['게임'],
  );
  const issued = (await f.request('/links', 'POST', { platform: 'discord' })).body;
  const links = new Links(f.store);
  links.verify(
    issued.code,
    incomingSchema.parse({
      platform: 'discord',
      accountId: 'receiving-a',
      senderId: 'external-exact',
      roomId: 'dm',
      eventId: 'proof',
      text: 'proof',
      occurredAt: Date.now(),
      direct: true,
    }),
    Date.now(),
  );
  assert.equal((await f.request(`/links/${issued.id}/confirm`, 'POST', {})).status, 200);
  assert.equal(f.store.list('grants').length, 0);
  const path = `/links/${issued.id}/sharing?sourceRoomId=${encodeURIComponent(room.id)}`;
  let data = (await f.request(path)).body;
  assert.equal(data.target.accountId, 'receiving-a');
  assert.equal(data.target.externalId, 'external-exact');
  assert.equal(data.direction, 'selected-memory-to-target-dm');
  assert.equal(data.automaticReverseSharing, false);
  assert.equal(data.rawConversationMerge, false);
  assert.equal(data.impact.activeGrants, 0);
  assert.deepEqual(
    data.choices.items.map((m: any) => m.id),
    [memory.id],
  );
  assert.equal(
    (
      await f.request(`/memories/${memory.id}/grants`, 'POST', {
        identityId: data.target.identityId,
        active: true,
      })
    ).status,
    200,
  );
  data = (await f.request(path)).body;
  assert.equal(data.impact.activeGrants, 1);
  assert.equal(data.selected[0].text, '선택할 게임 기억');
  f.store.put('memories', { ...memory, expiresAt: 0 });
  data = (await f.request(path)).body;
  assert.equal(data.selected[0].text, null);
  assert.equal(data.choices.total, 0);
  assert.equal(
    (
      await f.request(`/memories/${memory.id}/grants`, 'POST', {
        identityId: data.target.identityId,
        active: true,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await f.request(`/memories/${memory.id}/grants`, 'POST', {
        identityId: data.target.identityId,
        active: false,
      })
    ).status,
    200,
  );
  assert.equal((await f.request(path)).body.impact.activeGrants, 0);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(other.id).token;
  assert.equal((await f.request(path, 'GET', undefined, cookie)).status, 400);
  assert.equal((await f.request(`/links/${issued.id}/sharing?sourceRoomId=unknown`)).status, 400);
});
test('C175 unlinking one exact identity preserves another DM in the same receiving account; reproving the same identity creates no duplicate active link', async (t) => {
  const f = await httpFixture(t),
    actor = await setup(f),
    links = new Links(f.store);
  const connect = async (external: string, id: string) => {
    const e = incomingSchema.parse({
      platform: 'discord',
      accountId: 'same-bot',
      senderId: external,
      roomId: 'dm-' + external,
      eventId: id,
      text: '확인',
      direct: true,
      occurredAt: Date.now(),
    });
    await f.engine.receive(e);
    const issued = links.issue(actor, 'discord', Date.now());
    links.verify(issued.code, e, Date.now());
    return { event: e, link: links.confirm(actor, issued.link.id, Date.now()) };
  };
  const a = await connect('first', 'a'),
    b = await connect('second', 'b');
  links.unlink(actor, a.link.id);
  const other = f.store.list<Room>('rooms').find((r) => r.externalUserId === 'second')!;
  assert.equal(other.ownerId, actor);
  assert.equal(actorFor(f.store, b.event), actor);
  assert.equal(
    f.store
      .list<{ id: string; roomId: string; userId: string }>('members')
      .filter((m) => m.roomId === other.id && m.userId === actor).length,
    1,
  );
  const again = await connect('second', 'b2');
  assert.equal(
    f.store
      .list<{ id: string; status: string; identityId: string }>('links')
      .filter((l) => l.status === 'active' && l.identityId === again.link.identityId).length,
    1,
  );
  links.unlink(actor, b.link.id);
  assert.equal(actorFor(f.store, b.event), actor);
  assert.equal(links.confirm(actor, again.link.id, Date.now()).id, again.link.id);
});
test('C175 withdrawing one selected fact blocks its pending answer, invalidates derived context and retains zero cached bodies', async (t) => {
  let release!: () => void,
    entered!: () => void,
    hold = false;
  const started = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r)),
    seen: string[] = [];
  const f = await httpFixture(t, undefined, {
    name: 'synthetic',
    generate: async (input) => {
      seen.push(JSON.stringify(input));
      if (hold) {
        entered();
        await gate;
      }
      return { text: '게임 답변이야.', tokens: 1 };
    },
  });
  const actor = await setup(f),
    web = (await f.request('/rooms', 'POST', { name: 'source' })).body as Room,
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      roomId: web.id,
      senderId: actor,
      eventId: 'fact',
      text: '게임 이야기',
      occurredAt: Date.now(),
    });
  await f.engine.receive(e);
  const m = new MemoryService(f.store).propose(
    { actorId: actor, room: web, now: Date.now(), cap: 0 },
    '게임 비공개 SHARED_CANARY',
    ['["web","local","fact"]:user'],
    true,
    ['게임'],
  );
  const links = new Links(f.store),
    issued = links.issue(actor, 'instagram', Date.now()),
    dm = incomingSchema.parse({
      platform: 'instagram',
      accountId: 'bot',
      roomId: 'native-peer',
      senderId: 'native-peer',
      eventId: 'proof',
      text: '게임 이름',
      direct: true,
      occurredAt: Date.now(),
    });
  links.verify(issued.code, dm, Date.now());
  const link = links.confirm(actor, issued.link.id, Date.now());
  links.grant(actor, m.id, link.identityId!);
  hold = true;
  let sends = 0;
  const work = f.engine.receive({ ...dm, eventId: 'pending' }, async () => {
    sends++;
  });
  await started;
  assert.match(seen.at(-1)!, /SHARED_CANARY/);
  const result = await f.request(`/memories/${m.id}/grants`, 'POST', {
    identityId: link.identityId,
    active: false,
  });
  assert.equal(result.status, 200);
  release();
  await work;
  assert.equal(sends, 0);
  assert.equal(
    f.store
      .list<Turn>('turns')
      .filter((t) => t.role === 'assistant' && t.roomId !== web.id && t.status === 'sent').length,
    0,
  );
  hold = false;
  await f.engine.receive({ ...dm, eventId: 'after' });
  assert.doesNotMatch(seen.at(-1)!, /SHARED_CANARY/);
  assert.equal(new ModelRequests(f.store).stats().cachedBodies, 0);
  assert.equal((await f.request(`/links/${link.id}/sharing`)).body.impact.activeGrants, 0);
});
