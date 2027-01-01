import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { ParticipationPreferences } from '../packages/core/src/participation-preferences.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
import { DiscordCommands } from '../packages/adapters/src/discord/commands.js';
import { identityKey } from '../packages/core/src/scopes.js';
import type { Room } from '../packages/core/src/ports.js';
test('C165 Web participation values and Discord commands use the same mode, timing, targets and quota records', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id;
  f.store.put('identities', {
    id: identityKey('discord', 'bot', 'native'),
    platform: 'discord',
    accountId: 'bot',
    externalId: 'native',
    userId: actor,
    active: true,
  });
  const event = incomingSchema.parse({
      eventId: 'seed',
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:c',
      senderId: 'native',
      occurredAt: Date.now(),
      text: 'seed',
      direct: false,
    }),
    room = f.engine.roomFor(event),
    path = '/rooms/' + encodeURIComponent(room.id) + '/participation';
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  f.store.put('members', { id: 'other', roomId: room.id, userId: other.id, role: 'member' });
  assert.equal(
    (
      await f.request(path, 'PATCH', {
        mode: 'CONVERSATION',
        followupWindowMs: 15000,
        targets: { mode: 'selected', actorIds: [actor] },
        limits: { roomHourly: 2, minIntervalMs: 30000 },
      })
    ).status,
    200,
  );
  assert.equal((await f.request(path)).body.personal.automatic, true);
  const commands = new DiscordCommands(f.engine, {
      guilds: new Set(['g']),
      channels: new Set(['c']),
      dmUsers: new Set(),
      admins: new Set(['native']),
      adminRoles: new Set(),
    }),
    input = {
      id: 'cmd1',
      accountId: 'bot',
      senderId: 'native',
      bot: false,
      guildId: 'g',
      channelId: 'c',
      text: '!mode AUTO',
      mentioned: false,
      async send() {
        return 'synthetic';
      },
    };
  await commands.execute(input, { name: 'mode', args: ['AUTO'] });
  await commands.execute({ ...input, id: 'cmd2' }, { name: 'mode', args: ['timeout', '30'] });
  await commands.execute(
    { ...input, id: 'cmd3' },
    { name: 'mode', args: ['targets', 'selected', 'native'] },
  );
  const saved = (await f.request(path)).body;
  assert.equal(saved.mode.mode, 'AUTO');
  assert.equal(saved.window.windowMs, 30000);
  assert.deepEqual(saved.targets.actorIds, [actor]);
  assert.equal(saved.limits.roomHourly, 2);
  assert.equal(saved.limits.minIntervalMs, 600000);
  const cookie = 'nhs=' + f.auth.session(other.id).token;
  assert.equal((await f.request(path, 'PATCH', { mode: 'ALWAYS' }, cookie)).status, 403);
  assert.equal(
    (
      await f.request(
        '/rooms/' + encodeURIComponent(room.id) + '/participation/preference',
        'PATCH',
        { automatic: false },
        cookie,
      )
    ).body.automatic,
    false,
  );
  await f.request(path, 'PATCH', { mode: 'MENTION' });
  assert.match(
    String(await commands.execute({ ...input, id: 'cmd4' }, { name: 'mode', args: ['status'] })),
    /MENTION/,
  );
  assert.equal(
    (await f.request(path, 'PATCH', { targets: { mode: 'selected', actorIds: ['not-member'] } }))
      .status,
    400,
  );
});
test('C165 thread targets cannot widen a parent restriction and selection never grants room membership', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = f.store.list<any>('users')[0].id,
    event = incomingSchema.parse({
      eventId: 'e',
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:c',
      senderId: 'native',
      occurredAt: Date.now(),
      text: 'x',
    }),
    parent = f.engine.roomFor(event),
    thread = f.engine.roomFor({ ...event, threadId: 'thread' }),
    prefs = new ParticipationPreferences(f.store);
  for (const room of [parent, thread])
    for (const id of [owner, 'other'])
      f.store.put('members', { id: room.id + id, roomId: room.id, userId: id, role: 'member' });
  prefs.setTargets(parent, { mode: 'selected', actorIds: [owner] });
  prefs.setTargets(thread, { mode: 'all', actorIds: [] });
  assert.equal(prefs.status('other', thread).targetAllowed, false);
  assert.equal(prefs.status(owner, thread).automatic, true);
  assert.equal(prefs.targets(thread).source, 'room+parent');
  prefs.setTargets(thread, null);
  assert.equal(prefs.targets(thread).source, 'parent');
  assert.throws(() => prefs.setTargets(thread, { mode: 'selected', actorIds: ['stranger'] }));
  new ParticipationModes(f.store).setRoom(parent, 'OFF');
  new ParticipationModes(f.store).setRoom(thread, 'ALWAYS');
  assert.equal(new ParticipationModes(f.store).resolve(thread).mode, 'OFF');
});
test('C165 excluding an automatic target makes no classifier/model call but retains explicit requests', async (t) => {
  let calls = 0;
  const f = await httpFixture(t, undefined, {
    name: 'spy',
    async generate() {
      calls++;
      return { text: '명시적 요청 응답.', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    room = (await f.request('/rooms', 'POST', { name: 'targets', kind: 'group' })).body as Room,
    prefs = new ParticipationPreferences(f.store);
  prefs.setTargets(room, { mode: 'selected', actorIds: [] });
  new ParticipationModes(f.store).setRoom(room, 'ALWAYS');
  const e = incomingSchema.parse({
    eventId: 'blocked',
    platform: 'web',
    accountId: 'local',
    roomId: room.id,
    senderId: actor,
    occurredAt: Date.now(),
    text: '게임 질문',
    direct: false,
  });
  await f.engine.receive(e);
  assert.equal(calls, 0);
  await f.engine.receive({ ...e, eventId: 'explicit', direct: true });
  assert.equal(calls, 1);
});
test('C165 Web composer posts are structured direct bot requests in MENTION mode without a name trigger', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const room = (await f.request('/rooms', 'POST', { name: 'web-mention' })).body;
  await f.request(`/rooms/${room.id}/participation`, 'PATCH', { mode: 'MENTION' });
  await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'web-explicit',
    text: '그 구조 설명해줘',
  });
  await f.engine.drain();
  assert.equal(f.engine.turns(room.id).find((x) => x.role === 'assistant')?.status, 'sent');
});
