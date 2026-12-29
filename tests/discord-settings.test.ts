import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import {
  DiscordAdapter,
  type DiscordInput,
  type DiscordPolicy,
} from '../packages/adapters/src/discord/adapter.js';
import { DiscordSettings } from '../packages/adapters/src/discord/settings.js';
test('C36 persisted per-guild pause allows admin resume and never changes another guild', async () => {
  const s = new SqliteRepository(),
    p = new MockProvider(),
    e = new Engine(s, p);
  const policy: DiscordPolicy = {
    guilds: new Set(['g', 'h']),
    channels: new Set(['c']),
    dmUsers: new Set(),
    admins: new Set(['admin']),
    adminRoles: new Set(),
  };
  let a = new DiscordAdapter(e, policy, 0);
  const input: DiscordInput = {
    id: '1',
    accountId: 'bot',
    senderId: 'admin',
    guildId: 'g',
    channelId: 'c',
    bot: false,
    text: '!server off',
    mentioned: true,
    send: async () => 'remote',
  };
  await a.handle(input);
  a.stop();
  a = new DiscordAdapter(e, policy, 0);
  await a.handle({ ...input, id: '2', text: 'hello' });
  assert.equal(p.calls, 0);
  await a.handle({ ...input, id: '3', text: '!server on' });
  await a.handle({ ...input, id: '4', text: 'hello' });
  assert.equal(p.calls, 1);
  const settings = new DiscordSettings(s);
  settings.update('g', { style: 'rich' });
  assert.equal(new DiscordSettings(s).get('g').style, 'rich');
  assert.equal(settings.get('h').style, undefined);
  a.stop();
  s.close();
});
