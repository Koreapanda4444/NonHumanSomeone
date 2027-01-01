import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { Links } from '../packages/core/src/links.js';
import { DiscordSettings } from '../packages/adapters/src/discord/settings.js';
import { DiscordAdapter } from '../packages/adapters/src/discord/adapter.js';
import { discordEvent } from '../packages/adapters/src/discord/adapter.js';
async function memberRoom(
  f: Awaited<ReturnType<typeof httpFixture>>,
  actor: string,
  native: string,
) {
  const links = new Links(f.store),
    issued = links.issue(actor, 'discord', Date.now()),
    proof = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      senderId: native,
      roomId: 'dm-' + native,
      eventId: 'proof-' + native,
      text: 'proof',
      occurredAt: Date.now(),
      direct: true,
    });
  links.verify(issued.code, proof, Date.now());
  links.confirm(actor, issued.link.id, Date.now());
  const e = {
    ...proof,
    eventId: 'group-' + native,
    roomId: 'g:c',
    guildId: 'g',
    direct: false,
    mentioned: true,
    text: '길드 질문',
  };
  await f.engine.receive(e);
  return f.engine.roomFor(e);
}
test('C169b Web operator character selection persists in the shared Discord channel assignment and the next native message', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'root',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<{ id: string }>('users')[0]!.id;
  new CharacterCatalog(f.store).clone('heesu', 'guide');
  const room = await memberRoom(f, actor, 'native-root'),
    settings = new DiscordSettings(f.store);
  settings.update('g', { characterId: 'heesu' });
  assert.equal(
    (
      await f.request(`/rooms/${encodeURIComponent(room.id)}/settings`, 'PATCH', {
        characterId: 'guide',
        revision: 1,
      })
    ).status,
    200,
  );
  const a = new DiscordAdapter(
    f.engine,
    {
      guilds: new Set(['g']),
      channels: new Set(['c']),
      dmUsers: new Set(),
      admins: new Set(),
      adminRoles: new Set(),
    },
    0,
  );
  try {
    await a.handle({
      id: 'next',
      accountId: 'bot',
      senderId: 'native-root',
      guildId: 'g',
      channelId: 'c',
      text: '다음 네이티브 질문',
      bot: false,
      mentioned: true,
      send: async () => 'synthetic',
    });
    assert.equal(
      f.engine.roomFor(
        discordEvent(
          {
            id: 'query',
            accountId: 'bot',
            senderId: 'native-root',
            guildId: 'g',
            channelId: 'c',
            text: 'q',
            bot: false,
            mentioned: true,
            send: async () => '',
          },
          Date.now(),
        ),
      ).characterId,
      'guide',
    );
    assert.equal(
      settings.assignment(
        f.engine.roomFor(
          incomingSchema.parse({
            platform: 'discord',
            accountId: 'bot',
            senderId: 'native-root',
            roomId: 'g:c',
            eventId: 'q',
            text: 'q',
            occurredAt: Date.now(),
          }),
        ),
      ).source,
      'channel',
    );
  } finally {
    a.stop();
  }
});
test('C169b being the first stored guild speaker grants no Web server-management privilege; personal preferences remain usable', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'root',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const member = f.auth.createUser('member', 'synthetic-passphrase', 'member'),
    room = await memberRoom(f, member.id, 'native-member'),
    cookie = 'nhs=' + f.auth.session(member.id).token,
    path = '/rooms/' + encodeURIComponent(room.id);
  assert.equal(
    (await f.request(path + '/settings', 'PATCH', { enabled: false }, cookie)).status,
    403,
  );
  assert.equal(
    (await f.request(path + '/participation', 'PATCH', { mode: 'ALWAYS' }, cookie)).status,
    403,
  );
  assert.equal(
    (await f.request(path + '/participation', 'GET', undefined, cookie)).body.mayManage,
    false,
  );
  assert.equal(
    (
      await f.request(
        path + '/conversation/preference',
        'PATCH',
        { scope: 'room', value: { address: '내 호칭' } },
        cookie,
      )
    ).status,
    200,
  );
  assert.equal((await f.request(path + '/settings', 'GET', undefined, cookie)).status, 200);
});
