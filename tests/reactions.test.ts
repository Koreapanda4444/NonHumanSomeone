import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Reactions } from '../packages/core/src/reactions.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
import type { Room } from '../packages/core/src/ports.js';
import { DiscordAdapter, type DiscordInput } from '../packages/adapters/src/discord/adapter.js';
test('C142 approved scoped reaction assets honor user disable platform support and stale permissions', async () => {
  const s = new SqliteRepository(),
    r = new Reactions(s),
    room = { id: 'r', characterId: 'h' } as Room,
    asset = crypto.randomUUID();
  try {
    r.setAssets(room, [
      { id: 'gif', kind: 'gif', mediaId: asset, platforms: ['web', 'discord', 'instagram'] },
    ]);
    assert.equal(r.choose('u', room, 'web', 'request', () => true).attachmentIds?.[0], asset);
    assert.equal(r.choose('u', room, 'instagram', 'request', () => true).attachmentIds, undefined);
    assert.equal(r.choose('u', room, 'web', 'request', () => false).attachmentIds, undefined);
    r.setEnabled('u', room, false);
    assert.equal(r.choose('u', room, 'web', 'request', () => true).text, '알겠어.');
    assert.equal(r.enabled('other', room), true);
    assert.equal(r.assets({ ...room, id: 'private' }).length, 0);
  } finally {
    s.close();
  }
});
test('C142 definitive reaction rejection uses one text fallback while uncertain sends never retry the answer', async () => {
  for (const code of [50013, 99999]) {
    const s = new SqliteRepository(),
      engine = new Engine(s, new MockProvider()),
      adapter = new DiscordAdapter(
        engine,
        {
          guilds: new Set(),
          channels: new Set(),
          dmUsers: new Set(['u']),
          admins: new Set(),
          adminRoles: new Set(),
        },
        0,
      );
    let reactions = 0;
    const messages: string[] = [];
    const input: DiscordInput = {
      id: 'reaction',
      accountId: 'bot',
      senderId: 'u',
      bot: false,
      channelId: 'dm',
      text: '고마워',
      mentioned: false,
      react: async () => {
        reactions++;
        throw Object.assign(new Error('synthetic'), { code });
      },
      send: async (text) => {
        messages.push(text);
        return 'remote';
      },
    };
    try {
      const turn = await adapter.handle(input);
      assert.equal(reactions, 1);
      assert.equal(messages.filter((x) => x === '알겠어.').length, code === 50013 ? 1 : 0);
      assert.notEqual(typeof turn, 'string');
      assert.equal(
        typeof turn === 'object' ? turn.status : undefined,
        code === 50013 ? 'sent' : 'unknown',
      );
    } finally {
      adapter.stop();
      await engine.shutdown();
      s.close();
    }
  }
});
test('C142 disabling reactions before dispatch prevents the queued reaction', async () => {
  const s = new SqliteRepository(),
    engine = new Engine(s, new MockProvider());
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'reaction',
    occurredAt: Date.now(),
    text: '고마워',
  });
  let sends = 0;
  engine.options.reaction = (_e, actor, room) => {
    new Reactions(s).setEnabled(actor, room, false);
    return { text: '👍', reactionKind: 'emoji' };
  };
  try {
    const turn = await engine.receive(e, async () => {
      sends++;
    });
    assert.equal(sends, 0);
    assert.equal(turn?.status, 'cancelled');
  } finally {
    await engine.shutdown();
    s.close();
  }
});
