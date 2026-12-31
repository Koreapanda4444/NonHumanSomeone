import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { DiscordCommands, slashCommand } from '../packages/adapters/src/discord/commands.js';
import { discordEvent, type DiscordInput } from '../packages/adapters/src/discord/adapter.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
test('C70 text and slash mode commands share scoped authorization persistence and inheritance', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider(), { now: () => 1000 });
  const policy = {
    guilds: new Set(['g', 'other']),
    channels: new Set(['c']),
    dmUsers: new Set<string>(),
    admins: new Set(['admin']),
    adminRoles: new Set(['role']),
  };
  const commands = new DiscordCommands(engine, policy),
    modes = new ParticipationModes(store);
  const input: DiscordInput = {
    id: 'query',
    accountId: 'bot',
    senderId: 'ordinary',
    bot: false,
    guildId: 'g',
    channelId: 'c',
    text: '!mode',
    mentioned: false,
    send: async () => 'remote',
  };
  let sequence = 0;
  const run = (args: string[], senderId = 'admin', guildId = 'g', slash = false) =>
    commands.execute(
      { ...input, id: String(++sequence), senderId, guildId },
      slash ? slashCommand('mode', args.join(' ')) : { name: 'mode', args },
    );
  try {
    assert.match((await run([], 'ordinary'))!, /LEGACY/);
    assert.match((await run(['ALWAYS'], 'ordinary'))!, /관리자/);
    assert.match((await run(['server', 'MENTION']))!, /MENTION/);
    assert.match((await run(['CONVERSATION'], 'admin', 'g', true))!, /CONVERSATION/);
    assert.match((await run(['inherit']))!, /MENTION/);
    const other = engine.roomFor(discordEvent({ ...input, guildId: 'other' }, 1000));
    assert.equal(modes.resolve(other).mode, 'LEGACY');
    store.put('identities', {
      id: JSON.stringify(['discord', 'bot', 'owner-external']),
      platform: 'discord',
      accountId: 'bot',
      externalId: 'owner-external',
      userId: 'owner',
      active: true,
    });
    store.put('users', { id: 'owner', role: 'owner' });
    assert.match((await run(['AUTO'], 'owner-external'))!, /AUTO/);
    const room = engine.roomFor(discordEvent(input, 1000));
    assert.equal(new ParticipationModes(store).read(room)?.mode, 'AUTO');
    assert.match((await run(['invalid']))!, /!mode/);
    assert.equal(modes.read(room)?.mode, 'AUTO');
    assert.match((await run(['server', 'OFF']))!, /OFF/);
    assert.match((await run(['ALWAYS']))!, /OFF/);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C71 MENTION responds only to receiving-bot mentions or bot replies; OFF preserves authorized recovery', async () => {
  const { DiscordAdapter } = await import('../packages/adapters/src/discord/adapter.js');
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider, { now: () => 1000 });
  const policy = {
    guilds: new Set(['g']),
    channels: new Set(['c']),
    dmUsers: new Set<string>(),
    admins: new Set(['admin']),
    adminRoles: new Set<string>(),
  };
  const adapter = new DiscordAdapter(engine, policy, 0),
    modes = new ParticipationModes(store);
  const base: DiscordInput = {
    id: 'seed',
    accountId: 'bot',
    senderId: 'u',
    bot: false,
    guildId: 'g',
    channelId: 'c',
    text: 'plain',
    mentioned: false,
    mentionTargets: [],
    send: async () => 'remote',
  };
  const room = engine.roomFor(discordEvent(base, 1000));
  modes.setRoom(room, 'MENTION');
  let id = 0;
  const send = (text: string, patch: Partial<DiscordInput> = {}) =>
    adapter.handle({ ...base, id: String(++id), text, ...patch });
  try {
    for (const text of ['희수야', '희수', '희수라는 사람', '인용: 희수야', '<@other> 질문'])
      await send(text, { mentionTargets: text.includes('other') ? ['other'] : [] });
    assert.equal(provider.calls, 0);
    await send('봇 질문', { mentionTargets: ['bot'], mentioned: false });
    assert.equal(provider.calls, 1);
    await send('이어서 질문', { replyTo: 'bot-message', replyAuthorId: 'bot' });
    assert.equal(provider.calls, 2);
    await send('사람에게 질문', {
      replyTo: 'human-message',
      replyAuthorId: 'human',
      replyToBot: true,
    });
    assert.equal(provider.calls, 2);
    modes.setRoom(room, 'OFF');
    await send('실제 멘션', { mentionTargets: ['bot'] });
    assert.equal(provider.calls, 2);
    const result = await send('!mode MENTION', { senderId: 'admin' });
    assert.match(String(result), /MENTION/);
    await send('다시 질문', { mentionTargets: ['bot'] });
    assert.equal(provider.calls, 3);
  } finally {
    adapter.stop();
    await engine.shutdown();
    store.close();
  }
});
test('C72 conversation requires a direct start and follows its speaker and topic rather than every timely message', async () => {
  const { DiscordAdapter } = await import('../packages/adapters/src/discord/adapter.js');
  const store = new SqliteRepository(),
    provider = new MockProvider();
  let now = 1000;
  const engine = new Engine(store, provider, { now: () => now }),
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
  const base: DiscordInput = {
    id: 'seed',
    accountId: 'bot',
    senderId: 'a',
    bot: false,
    guildId: 'g',
    channelId: 'c',
    text: '게임 이야기',
    mentioned: false,
    mentionTargets: [],
    send: async () => 'remote',
  };
  const room = engine.roomFor(discordEvent(base, now));
  new ParticipationModes(store).setRoom(room, 'CONVERSATION');
  let id = 0;
  const send = (text: string, patch: Partial<DiscordInput> = {}) => {
    now++;
    return adapter.handle({ ...base, id: String(++id), text, ...patch });
  };
  try {
    await send('게임 질문이 있어');
    assert.equal(provider.calls, 0);
    await send('게임 구조 알려줘', { mentionTargets: ['bot'] });
    assert.equal(provider.calls, 1);
    await send('그건 얼마야?');
    assert.equal(provider.calls, 2);
    await send('ㅋㅋ', { senderId: 'b' });
    assert.equal(provider.calls, 2);
    await send('그건 얼마야?', { replyTo: 'human', replyAuthorId: 'b' });
    assert.equal(provider.calls, 2);
    await send('다른 주제인데 오늘 날씨 어때?');
    assert.equal(provider.calls, 2);
    await send('그럼 어떻게 해?');
    assert.equal(provider.calls, 2);
  } finally {
    adapter.stop();
    await engine.shutdown();
    store.close();
  }
});
test('C74 new allowlisted DMs use ALWAYS and dedicated channels can opt in without accepting bots self events or systems', async () => {
  const { DiscordAdapter } = await import('../packages/adapters/src/discord/adapter.js');
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider, { now: () => 1000 });
  const adapter = new DiscordAdapter(
    engine,
    {
      guilds: new Set(['g']),
      channels: new Set(['c', 'old']),
      dmUsers: new Set(['u']),
      admins: new Set(['admin']),
      adminRoles: new Set(),
    },
    0,
  );
  let sends = 0,
    reactions = 0,
    sequence = 0;
  const base: DiscordInput = {
    id: 'seed',
    accountId: 'bot',
    senderId: 'u',
    bot: false,
    channelId: 'dm',
    text: '안녕',
    mentioned: false,
    send: async () => {
      sends++;
      return 'remote';
    },
    react: async () => {
      reactions++;
    },
  };
  const send = (patch: Partial<DiscordInput> = {}) =>
    adapter.handle({ ...base, id: String(++sequence), ...patch });
  try {
    await send();
    assert.equal(provider.calls, 1);
    const dm = engine.roomFor(discordEvent(base, 1000));
    assert.deepEqual(new ParticipationModes(store).resolve(dm), {
      mode: 'ALWAYS',
      source: 'new_room_default',
    });
    await send({ text: '확인' });
    assert.equal(provider.calls, 1);
    assert.equal(reactions, 1);
    const last = String(sequence);
    await send({ id: last, text: '확인' });
    assert.equal(reactions, 1);
    for (const patch of [
      { senderId: 'denied' },
      { senderId: 'bot' },
      { bot: true },
      { system: true },
    ])
      await send(patch);
    assert.equal(provider.calls, 1);
    assert.equal(sends, 1);
    await send({ guildId: 'g', channelId: 'c', text: '일반 채널 발화' });
    const channel = engine.roomFor(discordEvent({ ...base, guildId: 'g', channelId: 'c' }, 1000));
    assert.equal(new ParticipationModes(store).resolve(channel).mode, 'CONVERSATION');
    assert.equal(provider.calls, 1);
    new ParticipationModes(store).setRoom(channel, 'ALWAYS');
    await send({ guildId: 'g', channelId: 'c', text: '전용 채널 발화' });
    assert.equal(provider.calls, 2);
    const old = engine.roomFor(discordEvent({ ...base, guildId: 'g', channelId: 'old' }, 1000));
    await send({ guildId: 'g', channelId: 'old', text: '구형 방의 일반 발화' });
    assert.equal(new ParticipationModes(store).resolve(old).mode, 'LEGACY');
    assert.equal(provider.calls, 2);
  } finally {
    adapter.stop();
    await engine.shutdown();
    store.close();
  }
});
