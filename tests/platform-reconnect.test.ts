import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { PlatformManager } from '../apps/server/src/platforms.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { DiscordAdapter, type DiscordInput } from '../packages/adapters/src/discord/adapter.js';
import { MediaService } from '../packages/storage/src/media.js';
const wait = async (check: () => boolean) => {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw Error('Reconnect condition timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};
test('C177 obsolete late startups close once, delayed reconnects cancel and shutdown releases operations without duplicate handles', async () => {
  const s = new SqliteRepository(),
    manager = new PlatformManager(s);
  let release!: () => void,
    started = 0,
    stopped = 0;
  manager.register('discord', async () => {
    started++;
    if (started === 1) await new Promise<void>((r) => (release = r));
    return {
      stop: () => {
        stopped++;
      },
      send: async () => 'remote',
    };
  });
  try {
    const first = manager.setEnabled('discord', true);
    await wait(() => started === 1);
    await manager.setEnabled('discord', false);
    assert.equal(manager.snapshot().discord!.connection, 'stopped');
    release();
    await first;
    await wait(() => stopped === 1);
    await manager.reconnect('discord', 5);
    assert.equal(started, 2);
    assert.equal(manager.stats().handles, 1);
    const delayed = manager.reconnect('discord', 1000);
    await wait(() => manager.snapshot().discord!.connection === 'reconnecting');
    await manager.setEnabled('discord', false);
    await delayed;
    assert.equal(started, 2);
    assert.equal(stopped, 2);
    assert.equal(manager.stats().handles, 0);
    await manager.reconnect('discord', 0);
    await Promise.all([manager.stop(), manager.stop()]);
    assert.equal(started, 3);
    assert.equal(stopped, 3);
    assert.deepEqual(manager.stats(), { handles: 0, operations: 0, controllers: 0 });
  } finally {
    await manager.stop();
    s.close();
  }
});
test('C177 restarting Discord cancels only Discord work while Web and Instagram model requests finish normally', async () => {
  const s = new SqliteRepository();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    entered = new Set<string>(),
    sent: string[] = [];
  const e = new Engine(s, {
      name: 'synthetic',
      generate: async (input) => {
        const platform = input.context!.roomId!;
        entered.add(platform);
        await gate;
        return { text: '허용된 플랫폼 응답이야.', tokens: 1 };
      },
    }),
    manager = new PlatformManager(s, (p) => e.cancelPlatform(p));
  manager.register('discord', async () => ({ stop: () => {}, send: async () => 'remote' }));
  await manager.setEnabled('discord', true);
  const tasks = (['web', 'discord', 'instagram'] as const).map((platform) => {
    const event = incomingSchema.parse({
      platform,
      accountId: 'account',
      roomId: platform,
      senderId: 'u',
      eventId: 'one',
      occurredAt: Date.now(),
      direct: true,
      text: '질문 알려줘',
    });
    return e.receive(event, async () => {
      sent.push(platform);
    });
  });
  try {
    await wait(() => entered.size === 3);
    await manager.setEnabled('discord', false);
    await manager.setEnabled('discord', true);
    release();
    await Promise.all(tasks);
    assert.deepEqual(sent.sort(), ['instagram', 'web']);
    assert.equal(
      s.get<{ id: string; value: number }>('settings', 'permissions-version'),
      undefined,
    );
  } finally {
    release();
    await manager.stop();
    await e.shutdown();
    s.close();
  }
});
test('C177 Discord stop releases buffered messages, typing subscriptions and media work; a fresh adapter does not replay accepted IDs', async () => {
  const s = new SqliteRepository();
  let calls = 0,
    sends = 0;
  const e = new Engine(s, {
      name: 'synthetic',
      generate: async () => {
        calls++;
        return { text: '정상 응답이야.', tokens: 1 };
      },
    }),
    policy = {
      guilds: new Set<string>(),
      channels: new Set<string>(),
      dmUsers: new Set(['u']),
      admins: new Set<string>(),
      adminRoles: new Set<string>(),
    };
  const base: DiscordInput = {
    id: 'buffered',
    accountId: 'bot',
    senderId: 'u',
    channelId: 'dm',
    bot: false,
    text: '질문',
    mentioned: false,
    send: async () => {
      sends++;
      return 'remote';
    },
  };
  const old = new DiscordAdapter(e, policy, 1000);
  try {
    const buffered = old.handle(base);
    old.stop();
    await buffered;
    assert.equal(calls, 0);
    assert.deepEqual(old.stats(), { pending: 0, typing: 0, subscriptions: 0, stopped: true });
    const fresh = new DiscordAdapter(e, policy, 0);
    await fresh.handle({ ...base, id: 'accepted' });
    fresh.stop();
    const next = new DiscordAdapter(e, policy, 0);
    await next.handle({ ...base, id: 'accepted' });
    await next.handle({ ...base, id: 'new' });
    assert.equal(calls, 2);
    assert.equal(sends, 2);
    next.stop();
    assert.equal(e.progress.listenerCount, 0);
  } finally {
    old.stop();
    await e.shutdown();
    s.close();
  }
});
test('C177 Instagram stop cancels in-flight media, retains stopped receipt state and avoids old backlog on restart', async () => {
  const s = new SqliteRepository();
  let entered = false,
    aborted = false,
    calls = 0,
    sends = 0;
  const e = new Engine(s, {
      name: 'synthetic',
      generate: async () => {
        calls++;
        return { text: '새 메시지 답변이야.', tokens: 1 };
      },
    }),
    media = new MediaService(s, {
      name: 'memory',
      put: async () => {},
      get: async () => Buffer.alloc(0),
      remove: async () => {},
    }),
    w = new InstagramWebhook(s, 'synthetic', 'verify', new Set(['bot'])),
    clients = new Map([
      [
        'bot',
        new InstagramClient('bot', 'synthetic', 'v99.0', async () => {
          sends++;
          return Response.json({ message_id: 'remote' });
        }),
      ],
    ]);
  const transport: typeof fetch = async (_url, init) => {
    entered = true;
    return new Promise<Response>((resolve, reject) => {
      init!.signal!.addEventListener(
        'abort',
        () => {
          aborted = true;
          reject(Error('cancelled'));
        },
        { once: true },
      );
    });
  };
  const old = new InstagramAdapter(e, w, clients, transport);
  old.attachMedia(media, undefined, false);
  const payload = (id: string, images = false) =>
    Buffer.from(
      JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: 'bot',
            messaging: [
              {
                sender: { id: 'u' },
                recipient: { id: 'bot' },
                timestamp: Date.now(),
                message: {
                  mid: id,
                  text: '입력 확인해줘',
                  ...(images
                    ? {
                        attachments: [
                          {
                            type: 'image',
                            payload: { url: 'https://scontent.cdninstagram.com/synthetic.png' },
                          },
                        ],
                      }
                    : {}),
                },
              },
            ],
          },
        ],
      }),
    );
  try {
    w.accept(payload('old', true));
    w.accept(payload('queued'));
    const draining = old.drain();
    await wait(() => entered);
    await old.stopAndDrain();
    await draining;
    assert.equal(aborted, true);
    assert.equal(calls, 0);
    assert.equal(sends, 0);
    assert.equal(w.pending().length, 0);
    assert.ok(
      s
        .list<{ id: string; reasonCode?: string }>('inbox')
        .filter((r) => r.id.startsWith('instagram-webhook:'))
        .every((r) => r.reasonCode === 'platform_stop'),
    );
    assert.deepEqual(old.stats(), { pending: 0, draining: false, stopped: true });
    const fresh = new InstagramAdapter(e, w, clients);
    await fresh.drain();
    assert.equal(calls, 0);
    w.accept(payload('new'));
    await Promise.all([fresh.drain(), fresh.drain()]);
    assert.equal(calls, 1);
    assert.equal(sends, 1);
    fresh.stop();
    assert.equal(s.list('media').length, 0);
  } finally {
    await old.stopAndDrain();
    await e.shutdown();
    s.close();
  }
});
test('C177 Discord stop immediately releases active typing and aborts a model request before sending', async () => {
  const s = new SqliteRepository();
  let entered = false,
    typing = 0,
    sends = 0;
  const e = new Engine(s, {
      name: 'synthetic',
      generate: async (input) => {
        entered = true;
        await new Promise<void>((resolve) => {
          if (input.signal!.aborted) return resolve();
          input.signal!.addEventListener('abort', () => resolve(), { once: true });
        });
        return { text: '도착하면 안 되는 응답', tokens: 1 };
      },
    }),
    a = new DiscordAdapter(
      e,
      {
        guilds: new Set(),
        channels: new Set(),
        dmUsers: new Set(['u']),
        admins: new Set(),
        adminRoles: new Set(),
      },
      0,
    );
  try {
    const work = a.handle({
      id: 'active',
      accountId: 'bot',
      senderId: 'u',
      channelId: 'dm',
      bot: false,
      text: '답변해줘',
      mentioned: false,
      typing: async () => {
        typing++;
      },
      send: async () => {
        sends++;
        return 'remote';
      },
    });
    await wait(() => entered);
    assert.ok(typing);
    a.stop();
    assert.equal(a.stats().typing, 0);
    assert.equal(a.stats().subscriptions, 0);
    assert.equal(e.progress.listenerCount, 0);
    await work;
    assert.equal(sends, 0);
    assert.equal(a.stats().pending, 0);
  } finally {
    a.stop();
    await e.shutdown();
    s.close();
  }
});
