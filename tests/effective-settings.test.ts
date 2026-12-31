import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import { DiscordCommands } from '../packages/adapters/src/discord/commands.js';
import { httpFixture } from './http-helper.js';
test('C66 command status and generated instructions use character global guild and room precedence identically', async () => {
  const store = new SqliteRepository();
  let observed: ModelInput | undefined;
  const engine = new Engine(
    store,
    {
      name: 'spy',
      generate: async (input) => {
        observed = input;
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'g:c',
    guildId: 'g',
    senderId: 'u',
    eventId: 'ask',
    occurredAt: 1000,
    text: '질문',
    direct: false,
    mentioned: true,
  });
  const room = engine.roomFor(event);
  store.put('settings', { id: 'default-style', value: { length: 'short', relation: 'up' } });
  store.put('settings', { id: 'discord-guild:g', style: 'normal', relation: 'same' });
  store.put('settings', {
    id: 'room-style:' + room.id,
    value: { length: 'rich', relation: 'down' },
  });
  const commands = new DiscordCommands(engine, {
    guilds: new Set(['g']),
    channels: new Set(['c']),
    dmUsers: new Set(),
    admins: new Set(['u']),
    adminRoles: new Set(),
  });
  const input = {
    id: 'status',
    accountId: 'bot',
    senderId: 'u',
    bot: false,
    guildId: 'g',
    channelId: 'c',
    text: '!status',
    mentioned: false,
    send: async () => 'remote',
  };
  try {
    const status = await commands.execute(input, { name: 'status', args: [] });
    assert.match(status!, /reply style: rich/);
    assert.match(status!, /persona age relation: down/);
    await engine.receive(event);
    assert.match(observed!.system, /"length":"rich"/);
    assert.match(observed!.system, /"relation":"down"/);
    const images = await commands.execute(
      { ...input, id: 'images' },
      { name: 'image', args: ['on'] },
    );
    assert.match(images!, /최종: 꺼짐/);
    assert.match(images!, /전역=false/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C66 operator final values exclude private names and addresses and room settings return the same resolution', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const room = (await f.request('/rooms', 'POST', { name: 'visible' })).body;
  f.store.put('settings', {
    id: 'default-style',
    value: { length: 'short', relation: 'up', address: 'PRIVATE_ADDRESS' },
  });
  const settings = await f.request(`/rooms/${room.id}/settings`);
  assert.equal(settings.body.effective.style.length, 'short');
  const status = await f.request('/admin/status');
  assert.equal(status.body.effectiveRooms[0].length, 'short');
  assert.equal(status.body.effectiveRooms[0].relation, 'up');
  assert.ok(!JSON.stringify(status.body).includes('PRIVATE_ADDRESS'));
});
