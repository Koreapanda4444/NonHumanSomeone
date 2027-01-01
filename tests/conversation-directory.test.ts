import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { Links } from '../packages/core/src/links.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { incomingSchema } from '../packages/core/src/types.js';
import type { Room } from '../packages/core/src/ports.js';
test('C176 same-character platform directory authorizes before grouping/counting and separates local facts, explicit DM grants, group context and display names', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'same-name',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<{ id: string }>('users')[0]!.id,
    links = new Links(f.store),
    web = (await f.request('/rooms', 'POST', { name: 'same-name' })).body as Room;
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: web.id,
    senderId: actor,
    eventId: 'source',
    occurredAt: Date.now(),
    text: 'PRIVATE_ORIGINAL_TRANSCRIPT',
  });
  await f.engine.receive(e);
  const memory = new MemoryService(f.store).propose(
    { actorId: actor, room: web, now: Date.now(), cap: 0 },
    'PRIVATE_SHARED_FACT',
    ['["web","local","source"]:user'],
    true,
    [],
  );
  const native = async (
    platform: 'discord' | 'instagram',
    accountId: string,
    external: string,
    linked = true,
    direct = true,
  ) => {
    const event = incomingSchema.parse({
      platform,
      accountId,
      roomId: direct ? 'dm-' + external : 'group',
      senderId: external,
      eventId: platform + external + direct,
      text: '해당 방의 질문',
      occurredAt: Date.now(),
      direct,
      mentioned: true,
    });
    let identityId: string | undefined;
    if (linked) {
      const issue = links.issue(actor, platform, Date.now());
      links.verify(issue.code, { ...event, direct: true }, Date.now());
      identityId = links.confirm(actor, issue.link.id, Date.now()).identityId;
    }
    await f.engine.receive(event);
    const room = f.engine.roomFor(event);
    f.store.put('rooms', { ...room, name: 'same-name' });
    return { room, identityId };
  };
  const discord = await native('discord', 'bot-d', 'd'),
    instagram = await native('instagram', 'bot-i', 'i'),
    group = await native('discord', 'bot-d', 'd', false, false),
    unlinked = await native('instagram', 'bot-i', 'same-name', false);
  let data = (await f.request('/conversations/directory')).body;
  assert.equal(data.automaticTranscriptMerge, false);
  assert.equal(data.identityMatching, 'verified-platform-account-and-user-id');
  assert.equal(data.groups.length, 1);
  const rooms = data.groups[0].rooms;
  assert.equal(rooms.length, 4);
  assert.equal(new Set(rooms.map((r: any) => r.id)).size, 4);
  assert.equal(
    rooms.some((r: any) => r.id === unlinked.room.id),
    false,
  );
  assert.equal(rooms.find((r: any) => r.id === web.id).memory.local, 1);
  assert.ok(rooms.filter((r: any) => r.id !== web.id).every((r: any) => r.memory.shared === 0));
  links.grant(actor, memory.id, instagram.identityId!);
  data = (await f.request('/conversations/directory')).body;
  const current = data.groups[0].rooms;
  assert.equal(current.find((r: any) => r.id === instagram.room.id).memory.shared, 1);
  assert.equal(current.find((r: any) => r.id === discord.room.id).memory.shared, 0);
  assert.equal(current.find((r: any) => r.id === group.room.id).memory.shared, 0);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_ORIGINAL_TRANSCRIPT|PRIVATE_SHARED_FACT/);
  const catalog = new CharacterCatalog(f.store);
  catalog.clone('heesu', 'guide');
  catalog.bind(instagram.room.id, 'guide');
  data = (await f.request('/conversations/directory')).body;
  assert.equal(data.groups.length, 2);
  assert.equal(data.groups.find((g: any) => g.characterId === 'guide').rooms[0].memory.shared, 0);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  assert.deepEqual(
    (
      await f.request(
        '/conversations/directory',
        'GET',
        undefined,
        'nhs=' + f.auth.session(other.id).token,
      )
    ).body.groups,
    [],
  );
});
