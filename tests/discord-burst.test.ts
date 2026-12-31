import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import {
  DiscordAdapter,
  type DiscordInput,
  type DiscordPolicy,
} from '../packages/adapters/src/discord/adapter.js';
test('C61 one adapter reply for a later mention; duplicate native IDs remain deduplicated after buffer restart', async () => {
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider, { now: () => 1000 });
  const policy: DiscordPolicy = {
    guilds: new Set(['g']),
    channels: new Set(['c']),
    dmUsers: new Set(),
    admins: new Set(),
    adminRoles: new Set(),
  };
  let sends = 0;
  const event: DiscordInput = {
    id: 'one',
    accountId: 'bot',
    senderId: 'u',
    bot: false,
    guildId: 'g',
    channelId: 'c',
    text: '앞선 일반 발화',
    mentioned: false,
    send: async () => {
      sends++;
      return 'remote';
    },
  };
  const adapter = new DiscordAdapter(engine, policy, 10);
  await Promise.all([
    adapter.handle(event),
    adapter.handle({ ...event, id: 'two', mentioned: true, text: '<@bot> 질문이 있어' }),
    adapter.handle({ ...event, id: 'two', mentioned: true }),
  ]);
  assert.equal(sends, 1);
  assert.equal(provider.calls, 1);
  adapter.stop();
  const restarted = new DiscordAdapter(engine, policy, 0);
  await restarted.handle({ ...event, id: 'two', mentioned: true });
  assert.equal(sends, 1);
  assert.equal(provider.calls, 1);
  restarted.stop();
  await engine.shutdown();
  store.close();
});
