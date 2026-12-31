import test from 'node:test';
import assert from 'node:assert/strict';
import { composeMessages, platformChunks } from '../packages/core/src/message-composition.js';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import {
  DiscordAdapter,
  discordEvent,
  type DiscordInput,
} from '../packages/adapters/src/discord/adapter.js';
test('C101 semantic messages share one generation and independent durable chunks while protected content stays intact', async () => {
  const text = [
      '첫 번째 설명은 ' + '가'.repeat(70) + '.',
      '두 번째 내용은 ' + '나'.repeat(70) + '.',
      '마지막 정리는 ' + '다'.repeat(70) + '.',
    ].join('\n\n'),
    config = { frequency: 100, maxPieces: 3 };
  assert.equal(composeMessages('짧은 답.', 'seed', config).length, 1);
  for (const protectedText of ['```ts\n' + text + '\n```', text + ' https://example.test/경로'])
    assert.deepEqual(composeMessages(protectedText, 'seed', config), [protectedText]);
  const family = '👩‍👩‍👧‍👦';
  const chunks = platformChunks(family.repeat(400), 2000);
  assert.equal(chunks.join(''), family.repeat(400));
  assert.ok(chunks.every((c) => c.length <= 2000 && c.length % family.length === 0));
  const store = new SqliteRepository();
  let calls = 0;
  const sent: string[] = [];
  const engine = new Engine(store, {
      name: 'spy',
      generate: async () => {
        calls++;
        return { text, tokens: 1 };
      },
    }),
    adapter = new DiscordAdapter(
      engine,
      {
        guilds: new Set(['g']),
        channels: new Set(['c']),
        dmUsers: new Set(),
        admins: new Set(),
        adminRoles: new Set(),
      },
      0,
    );
  const input: DiscordInput = {
    id: 'one',
    accountId: 'bot',
    senderId: 'u',
    guildId: 'g',
    channelId: 'c',
    bot: false,
    mentioned: true,
    text: '자세한 설명',
    send: async (part) => {
      sent.push(part);
      return 'remote' + sent.length;
    },
  };
  const room = engine.roomFor(discordEvent(input, Date.now()));
  store.put('settings', { id: 'message-composition:' + room.id, value: config });
  try {
    const turn = await adapter.handle(input);
    assert.equal(calls, 1);
    assert.ok(turn && typeof turn !== 'string');
    assert.equal(turn.pieces!.length, 3);
    assert.equal(sent.length, 3);
    assert.equal(
      store
        .list<{ id: string; status: string }>('outbox')
        .filter((r) => r.id.includes(':chunk:') && r.status === 'sent').length,
      3,
    );
  } finally {
    adapter.stop();
    await engine.shutdown();
    store.close();
  }
});
