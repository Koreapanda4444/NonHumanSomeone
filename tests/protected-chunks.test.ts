import test from 'node:test';
import assert from 'node:assert/strict';
import { splitText } from '../packages/adapters/src/discord/delivery.js';
import { platformChunks } from '../packages/core/src/message-composition.js';
test('C110c platform limits keep URLs atomic and long Discord code blocks balanced', () => {
  const url = 'https://example.test/' + 'path'.repeat(25),
    text = '앞 설명 '.repeat(15) + url + ' 뒤 설명 '.repeat(15);
  const pieces = platformChunks(text, 160);
  assert.equal(pieces.join(''), text);
  assert.ok(pieces.some((p) => p.includes(url)));
  assert.ok(pieces.every((p) => p.length <= 160));
  const code =
    '```ts\n' + Array.from({ length: 100 }, (_, i) => `const n${i} = ${i};`).join('\n') + '\n```';
  const codeParts = splitText(code, 300);
  assert.ok(codeParts.length > 1);
  assert.ok(
    codeParts.every(
      (part) => part.length <= 300 && part.startsWith('```ts\n') && part.endsWith('\n```'),
    ),
  );
  for (let i = 0; i < 100; i++)
    assert.equal(codeParts.filter((p) => p.includes(`const n${i} = ${i};`)).length, 1);
  assert.throws(() => platformChunks('https://example.test/' + 'p'.repeat(300), 160), /URL/);
});
test('C110c an unsendable protected span fails before platform transmission with one clear notice', async () => {
  const { Engine } = await import('../packages/core/src/engine.js'),
    { SqliteRepository } = await import('../packages/storage/src/index.js'),
    { DiscordAdapter } = await import('../packages/adapters/src/discord/adapter.js');
  const store = new SqliteRepository();
  let calls = 0;
  const sent: string[] = [];
  const engine = new Engine(store, {
      name: 'spy',
      generate: async () => {
        calls++;
        return { text: 'https://example.test/' + 'p'.repeat(3000), tokens: 1 };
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
  try {
    const turn = await adapter.handle({
      id: 'one',
      accountId: 'bot',
      senderId: 'u',
      bot: false,
      guildId: 'g',
      channelId: 'c',
      text: '설명해줘',
      mentioned: true,
      send: async (text) => {
        sent.push(text);
        return 'remote';
      },
    });
    assert.ok(turn && typeof turn !== 'string');
    assert.equal(turn.status, 'failed');
    assert.equal(turn.reasonCode, 'protected_text_limit');
    assert.equal(calls, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /메시지 길이를 넘었어/);
    assert.equal(sent[0]!.includes('example.test'), false);
  } finally {
    adapter.stop();
    await engine.shutdown();
    store.close();
  }
});
