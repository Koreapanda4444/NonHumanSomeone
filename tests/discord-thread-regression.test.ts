import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
import {
  discordEvent,
  DiscordAdapter,
  type DiscordInput,
} from '../packages/adapters/src/discord/adapter.js';
import { sendChunks, replyOrFallback } from '../packages/adapters/src/discord/delivery.js';
import { Outbox } from '../packages/core/src/outbox.js';
import type { ModelInput } from '../packages/core/src/types.js';
test('C170 thread overrides inherit parent stops, keep speaker context isolated and release typing after work', async () => {
  const s = new SqliteRepository(),
    seen: ModelInput[] = [];
  let typing = 0,
    sends = 0;
  const e = new Engine(s, {
      name: 'synthetic',
      generate: async (x) => {
        seen.push(x);
        return { text: '이 스레드의 합성 답변이야.', tokens: 1 };
      },
    }),
    a = new DiscordAdapter(
      e,
      {
        guilds: new Set(['g']),
        channels: new Set(['parent']),
        dmUsers: new Set(),
        admins: new Set(),
        adminRoles: new Set(),
      },
      0,
    ),
    modes = new ParticipationModes(s);
  const base: DiscordInput = {
    id: 'seed',
    accountId: 'bot',
    senderId: 'u',
    guildId: 'g',
    channelId: 'parent',
    text: 'parent secret',
    bot: false,
    mentioned: true,
    send: async () => 'r' + ++sends,
    typing: async () => {
      typing++;
    },
  };
  let n = 0;
  const post = (patch: Partial<DiscordInput>) => a.handle({ ...base, ...patch, id: String(++n) });
  try {
    const parent = e.roomFor(discordEvent(base, Date.now()));
    modes.setRoom(parent, 'MENTION');
    const t1 = { ...base, channelId: 'one', parentChannelId: 'parent', threadId: 'one' },
      t2 = { ...t1, channelId: 'two', threadId: 'two' };
    const one = e.roomFor(discordEvent(t1, Date.now())),
      two = e.roomFor(discordEvent(t2, Date.now()));
    modes.setRoom(one, 'CONVERSATION');
    modes.setRoom(two, 'MENTION');
    await post({ ...t1, text: 'thread-one-private-topic' });
    await post({ ...t1, text: '그건 어떻게 해?', mentioned: false });
    assert.equal(seen.length, 2);
    await post({ ...t2, text: 'thread-two-private-topic', mentioned: false });
    assert.equal(seen.length, 2);
    await post({
      ...t2,
      text: 'thread-two-specific-question',
      replyTo: 'deleted-bot-reference',
      replyToBot: true,
    });
    assert.equal(seen.length, 3);
    assert.doesNotMatch(JSON.stringify(seen[2]), /thread-one-private-topic/);
    modes.setRoom(parent, 'OFF');
    await post({ ...t1, text: 'blocked direct', mentioned: true });
    assert.equal(seen.length, 3);
    modes.setRoom(parent, 'MENTION');
    await post({ ...t2, text: 'after parent resume' });
    assert.equal(seen.length, 4);
    assert.ok(typing >= 4);
    assert.equal(sends, 4);
    const count = typing;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(typing, count);
    assert.equal(e.progress.listenerCount, 0);
  } finally {
    a.stop();
    await e.shutdown();
    s.close();
  }
});
test('C170 stored successful Unicode chunks retain remote IDs; uncertain partial sends are not retried and deleted reply fallback is narrow', async () => {
  const s = new SqliteRepository(),
    out = new Outbox(s),
    event = discordEvent(
      {
        id: 'chunk',
        accountId: 'bot',
        senderId: 'u',
        guildId: 'g',
        channelId: 'thread',
        parentChannelId: 'parent',
        threadId: 'thread',
        text: 'q',
        mentioned: true,
        bot: false,
        send: async () => '',
      },
      1,
    );
  let calls = 0;
  const input: DiscordInput = {
    id: 'chunk',
    accountId: 'bot',
    senderId: 'u',
    channelId: 'thread',
    text: 'q',
    mentioned: true,
    bot: false,
    send: async () => 'sent-' + ++calls,
  };
  try {
    const text = '한글😀 '.repeat(550);
    assert.equal(await sendChunks(out, event, input, text), 'sent-1');
    const count = calls;
    assert.equal(await sendChunks(out, event, input, text), 'sent-1');
    assert.equal(calls, count);
    assert.ok(
      s
        .list<{ id: string; destination: { threadId?: string } }>('outbox')
        .every((r) => r.destination.threadId === 'thread'),
    );
    const failed = { ...event, eventId: 'uncertain' };
    let parts = 0;
    const sender = {
      ...input,
      send: async () => {
        if (++parts === 2) throw Error('lost ack');
        return 'first';
      },
    };
    await assert.rejects(() => sendChunks(out, failed, sender, text));
    await assert.rejects(() => sendChunks(out, failed, sender, text));
    assert.equal(parts, 2);
    let fallback = 0;
    assert.equal(
      await replyOrFallback(
        async () => {
          throw { code: 10008 };
        },
        async () => {
          fallback++;
          return 'attachment-channel';
        },
      ),
      'attachment-channel',
    );
    await assert.rejects(() =>
      replyOrFallback(
        async () => {
          throw { code: 50013 };
        },
        async () => {
          fallback++;
          return 'forbidden';
        },
      ),
    );
    assert.equal(fallback, 1);
  } finally {
    s.close();
  }
});
