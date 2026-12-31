import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import {
  DiscordAdapter,
  type DiscordPolicy,
  type DiscordInput,
} from '../packages/adapters/src/discord/adapter.js';
import type { ModelInput } from '../packages/core/src/types.js';
test('C34 three speakers share a channel context while each thread stays separate', async () => {
  const s = new SqliteRepository();
  const seen: ModelInput[] = [];
  const e = new Engine(s, {
    name: 'fake',
    generate: async (x) => {
      seen.push(x);
      return { text: 'reply.', tokens: 1 };
    },
  });
  const p: DiscordPolicy = {
    guilds: new Set(['g']),
    channels: new Set(['c']),
    dmUsers: new Set(),
    admins: new Set(),
    adminRoles: new Set(),
  };
  const adapter = new DiscordAdapter(e, p, 0);
  const m: DiscordInput = {
    id: 'a',
    accountId: 'bot',
    senderId: 'alice',
    bot: false,
    guildId: 'g',
    channelId: 'c',
    text: 'alice topic',
    mentioned: false,
    send: async () => 'remote',
  };
  await adapter.handle(m);
  await adapter.handle({ ...m, id: 'b', senderId: 'bob', text: 'bob topic' });
  await adapter.handle({
    ...m,
    id: 'c',
    senderId: 'carol',
    text: 'what do you think?',
    mentioned: true,
  });
  assert.deepEqual(
    seen[0]?.messages.filter((x) => x.senderId).map((x) => x.senderId),
    ['alice', 'bob', 'carol'].map((id) => JSON.stringify(['discord', 'bot', id])),
  );
  await adapter.handle({
    ...m,
    id: 'd',
    channelId: 'thread',
    parentChannelId: 'c',
    threadId: 'thread',
    mentioned: true,
    text: 'new thread',
  });
  assert.doesNotMatch(JSON.stringify(seen[1]), /alice topic|bob topic/);
  adapter.stop();
  s.close();
});
