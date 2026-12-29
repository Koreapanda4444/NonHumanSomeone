import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import {
  DiscordAdapter,
  type DiscordPolicy,
  type DiscordInput,
} from '../packages/adapters/src/discord/adapter.js';
export const policy: DiscordPolicy = {
  guilds: new Set(['g']),
  channels: new Set(['c']),
  dmUsers: new Set(['u']),
  admins: new Set(),
  adminRoles: new Set(),
};
test('C33 Discord only responds to allowed DM users and mentions in allowed guild channels', async () => {
  const s = new SqliteRepository(),
    p = new MockProvider(),
    e = new Engine(s, p),
    a = new DiscordAdapter(e, policy, 0);
  let sends = 0;
  const m: DiscordInput = {
    id: 'e',
    accountId: 'bot',
    senderId: 'u',
    bot: false,
    channelId: 'dm',
    text: 'hi',
    mentioned: false,
    send: async () => {
      sends++;
      return 'remote';
    },
  };
  await a.handle(m);
  await a.handle({ ...m, id: 'f', senderId: 'other' });
  await a.handle({ ...m, id: 'g', guildId: 'g', channelId: 'c', mentioned: true });
  await a.handle({ ...m, id: 'h', guildId: 'g', channelId: 'other', mentioned: true });
  await a.handle({ ...m, id: 'i', bot: true });
  assert.equal(sends, 2);
  assert.equal(p.calls, 2);
  a.stop();
  s.close();
});
