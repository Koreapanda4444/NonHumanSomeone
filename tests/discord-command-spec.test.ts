import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  commandSpecs,
  commandHelp,
  slashRegistration,
} from '../packages/adapters/src/discord/command-spec.js';
import {
  DiscordCommands,
  parseCommand,
  slashCommand,
} from '../packages/adapters/src/discord/commands.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import type { DiscordInput } from '../packages/adapters/src/discord/adapter.js';
test('C168 one definition supplies prefix/slash help, argument options and explicit manual registration', () => {
  const spec = slashRegistration();
  assert.deepEqual(
    spec.map((c) => c.name),
    commandSpecs.map((c) => c.name),
  );
  assert.equal(new Set(spec.map((c) => c.name)).size, spec.length);
  for (const c of commandSpecs) {
    assert.match(commandHelp(c.name), new RegExp('!' + c.name + ' / /' + c.name));
    assert.ok(commandHelp(c.name).includes(c.access));
    assert.equal(spec.find((x) => x.name === c.name)!.options.length, c.usage ? 1 : 0);
  }
  const manual = readFileSync('scripts/register-discord.ts', 'utf8');
  assert.match(manual, /DISCORD_REGISTER_COMMANDS !== 'true'/);
  assert.match(manual, /slashRegistration\(\)/);
  assert.match(manual, /DISCORD_ALLOWED_GUILDS/);
});
test('C168 prefix and slash execute the same help, reads, personal writes, errors and manager denials without registration', async () => {
  const s = new SqliteRepository(),
    p = new MockProvider(),
    e = new Engine(s, p),
    c = new DiscordCommands(e, {
      guilds: new Set(['g']),
      channels: new Set(['c']),
      dmUsers: new Set(),
      admins: new Set(),
      adminRoles: new Set(),
    });
  const input: DiscordInput = {
    id: 'x',
    accountId: 'bot',
    senderId: 'u',
    guildId: 'g',
    channelId: 'c',
    bot: false,
    text: '',
    mentioned: false,
    send: async () => 'remote',
  };
  let n = 0;
  for (const text of [
    '!help',
    '!help mode',
    '!help unknown',
    '!status',
    '!mode',
    '!mode AUTO',
    '!mode timeout 15',
    '!participation off room',
    '!participation nonsense',
    '!preference speech polite',
    '!preference speech bad',
    '!image on',
    '!style rich',
    '!server off',
    '!persona heesu same',
    '!memory reset',
    '!link CODE',
    '!voice status',
    '!unknown',
  ]) {
    const prefix = parseCommand(text)!;
    assert.deepEqual(prefix, slashCommand(prefix.name, prefix.args.join(' ')));
    const a = await c.execute({ ...input, id: String(++n), text }, prefix),
      b = await c.execute(
        { ...input, id: String(++n), text },
        slashCommand(prefix.name, prefix.args.join(' ')),
      );
    assert.equal(a, b, text);
  }
  assert.equal(p.calls, 0);
  s.close();
});
