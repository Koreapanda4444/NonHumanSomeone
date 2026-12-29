import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import {
  DiscordCommands,
  parseCommand,
  slashCommand,
  commandAdmin,
} from '../packages/adapters/src/discord/commands.js';
import type { DiscordPolicy, DiscordInput } from '../packages/adapters/src/discord/adapter.js';
test('C35 prefix and slash share validation privileges and settings without model calls', async () => {
  const s = new SqliteRepository(),
    provider = new MockProvider(),
    e = new Engine(s, provider);
  const policy: DiscordPolicy = {
    guilds: new Set(['g']),
    channels: new Set(['c']),
    dmUsers: new Set(['u']),
    admins: new Set(),
    adminRoles: new Set(),
  };
  const input: DiscordInput = {
    id: '1',
    accountId: 'bot',
    senderId: 'u',
    guildId: 'g',
    channelId: 'c',
    bot: false,
    text: '!style rich',
    mentioned: false,
    send: async () => 'remote',
  };
  assert.equal(commandAdmin(input, policy), false);
  const commands = new DiscordCommands(e, policy);
  assert.match((await commands.execute(input, parseCommand(input.text)!))!, /관리자/);
  policy.admins.add('u');
  const a = await commands.execute({ ...input, id: '2' }, parseCommand(input.text)!);
  const b = await commands.execute({ ...input, id: '3' }, slashCommand('style', 'rich'));
  assert.equal(a, b);
  assert.match(
    (await commands.execute({ ...input, id: '4' }, slashCommand('memory', 'reset')))!,
    /DM/,
  );
  assert.equal(provider.calls, 0);
  s.close();
});
