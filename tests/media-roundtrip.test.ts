import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine, type Turn } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MediaService, type ObjectBackend } from '../packages/storage/src/media.js';
import { MediaLinks } from '../packages/storage/src/media-links.js';
import { configureImages } from '../apps/server/src/image-runtime.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import { DiscordAdapter, type DiscordInput } from '../packages/adapters/src/discord/adapter.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { receiveRemoteMedia } from '../packages/adapters/src/remote-media.js';
import { actorFor } from '../packages/core/src/scopes.js';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
for (const platform of ['web', 'discord', 'instagram'] as const)
  test(`C143 ${platform} mocked inbound image confirmation generation delivery expiry and duplicate receipts share the common media contract`, async () => {
    const s = new SqliteRepository(),
      seen: ModelInput[] = [],
      blobs = new Map<string, Buffer>();
    let now = Date.now(),
      generated = 0,
      downloads = 0,
      delivered = 0;
    const engine = new Engine(
      s,
      {
        name: 'synthetic-vision',
        supportsVision: true,
        generate: async (input) => {
          seen.push(input);
          return { text: '내용을 확인했어.', tokens: 1 };
        },
      },
      { now: () => now },
    );
    const backend: ObjectBackend = {
      name: 'mock',
      put: async (k, b) => {
        blobs.set(k, b);
      },
      get: async (k) => blobs.get(k)!,
      remove: async (k) => {
        blobs.delete(k);
      },
    };
    const media = new MediaService(s, backend, () => now),
      links = new MediaLinks(media, 'https://public.example', () => now);
    configureImages(
      engine,
      media,
      true,
      {
        IMAGE_PROVIDER: 'openai',
        IMAGE_MODEL: 'synthetic-image',
        OPENAI_IMAGE_API_KEY: 'synthetic-image-key',
        IMAGE_ENABLED: 'true',
      },
      async () => {
        generated++;
        return Response.json({ data: [{ b64_json: png.toString('base64') }] });
      },
    );
    const fetchMedia: typeof fetch = async () => {
      downloads++;
      return new Response(png, { headers: { 'Content-Type': 'image/png' } });
    };
    const event = incomingSchema.parse({
      platform,
      accountId: platform === 'web' ? 'local' : 'bot',
      senderId: 'u',
      roomId: 'dm',
      eventId: 'inbound',
      occurredAt: now,
      text: '첨부 이미지를 설명해줘',
      direct: true,
    });
    let discord: DiscordAdapter | undefined;
    try {
      let invoke: (id: string, text: string, images?: boolean) => Promise<Turn | undefined>;
      if (platform === 'web')
        invoke = async (id, text, images = false) => {
          const e = { ...event, eventId: id, text };
          const room = engine.roomFor(e);
          const attachments = images
            ? [
                {
                  id: (await media.create('u', room.id, png, 'image/png', 'input.png')).id,
                  mime: 'image/png',
                },
              ]
            : [];
          return engine.receive({ ...e, attachments });
        };
      else if (platform === 'discord') {
        discord = new DiscordAdapter(
          engine,
          {
            guilds: new Set(),
            channels: new Set(),
            dmUsers: new Set(['u']),
            admins: new Set(),
            adminRoles: new Set(),
          },
          0,
          media,
          fetchMedia,
        );
        invoke = async (id, text, images = false) => {
          const input: DiscordInput = {
            id,
            accountId: 'bot',
            senderId: 'u',
            bot: false,
            channelId: 'dm',
            text,
            mentioned: false,
            attachments: images
              ? [
                  {
                    url: 'https://cdn.discordapp.com/attachments/synthetic/input.png',
                    name: 'input.png',
                    mime: 'image/png',
                    size: 8,
                  },
                ]
              : [],
            send: async () => 'text',
            sendFiles: async (_text, files) => {
              assert.equal(files[0]?.bytes.length, 8);
              delivered++;
              return 'file';
            },
          };
          const result = await discord!.handle(input);
          return typeof result === 'object' ? result : undefined;
        };
      } else {
        const webhook = new InstagramWebhook(
            s,
            'synthetic',
            'verify',
            new Set(['bot']),
            () => true,
            () => now,
          ),
          client = new InstagramClient('bot', 'synthetic', 'v99.0', async (_url, init) => {
            const body = JSON.parse(String(init?.body));
            if (body.message.attachment) {
              const u = new URL(body.message.attachment.payload.url),
                parts = u.pathname.split('/');
              assert.equal((await links.read(parts.at(-2)!, parts.at(-1)!)).bytes.length, 8);
              delivered++;
            }
            return Response.json({ message_id: 'remote-' + delivered });
          }),
          adapter = new InstagramAdapter(engine, webhook, new Map([['bot', client]]), fetchMedia);
        adapter.attachMedia(media, links, true);
        invoke = async (id, text, images = false) => {
          const raw = Buffer.from(
            JSON.stringify({
              object: 'instagram',
              entry: [
                {
                  id: 'bot',
                  messaging: [
                    {
                      sender: { id: 'u' },
                      recipient: { id: 'bot' },
                      timestamp: now,
                      message: {
                        mid: id,
                        ...(text ? { text } : {}),
                        ...(images
                          ? {
                              attachments: [
                                {
                                  type: 'image',
                                  payload: {
                                    url: 'https://scontent.cdninstagram.com/synthetic/input.png',
                                  },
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
          webhook.accept(raw);
          await adapter.drain();
          const receipt = webhook.pending();
          assert.equal(receipt.length, 0);
          return s
            .list<Turn>('turns')
            .find(
              (t) =>
                t.role === 'assistant' &&
                t.sourceEventId === JSON.stringify(['instagram', 'bot', id]),
            );
        };
      }
      await invoke('inbound', platform === 'instagram' ? '' : '첨부 이미지를 설명해줘', true);
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.media?.[0]?.data, png.toString('base64'));
      assert.equal(downloads, platform === 'web' ? 0 : 1);
      const proposal = await invoke('proposal', '사진 한 장');
      assert.equal(proposal?.imageGeneration?.status, 'awaiting_confirmation');
      assert.equal(generated, 0);
      const result = await invoke('confirmation', '응');
      assert.equal(result?.status, 'sent');
      assert.equal(result?.imageGeneration?.status, 'succeeded');
      assert.equal(generated, 1);
      assert.equal(delivered, platform === 'web' ? 0 : 1);
      await invoke('confirmation', '응');
      assert.equal(generated, 1);
      const asset = result!.attachmentIds![0]!,
        actor = actorFor(s, event);
      assert.equal((await media.read(actor, asset)).bytes.length, 8);
      await assert.rejects(media.read('other', asset));
      const token = new URL(links.issue(actor, asset)).pathname.split('/').at(-1)!;
      now = media.metadata(actor, asset).expiresAt + 1;
      await assert.rejects(links.read(asset, token));
      assert.equal(media.list(actor, engine.roomFor(event).id).total, 0);
      assert.equal(
        s
          .list<{ id: string; remoteAttachments?: unknown }>('inbox')
          .some((r) => r.remoteAttachments !== undefined),
        false,
      );
    } finally {
      discord?.stop();
      await engine.shutdown();
      s.close();
    }
  });
test('C143 permission withdrawal while receiving remote bytes prevents persistence and models, and late generated uploads are discarded', async () => {
  const s = new SqliteRepository(),
    blobs = new Map<string, Buffer>();
  let onPut = () => {},
    calls = 0;
  const engine = new Engine(s, {
    name: 'spy',
    generate: async () => {
      calls++;
      return { text: '확인했어.', tokens: 1 };
    },
  });
  const media = new MediaService(s, {
    name: 'mock',
    put: async (k, b) => {
      blobs.set(k, b);
      onPut();
    },
    get: async (k) => blobs.get(k)!,
    remove: async (k) => {
      blobs.delete(k);
    },
  });
  configureImages(
    engine,
    media,
    false,
    {
      IMAGE_PROVIDER: 'openai',
      IMAGE_MODEL: 'synthetic',
      OPENAI_IMAGE_API_KEY: 'synthetic',
      IMAGE_ENABLED: 'true',
    },
    async () => Response.json({ data: [{ b64_json: png.toString('base64') }] }),
  );
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    senderId: 'u',
    roomId: 'dm',
    eventId: 'in',
    occurredAt: Date.now(),
    text: '첨부',
    direct: true,
  });
  try {
    const room = engine.roomFor(event),
      actor = actorFor(s, event);
    const clear = () => {
      for (const m of s.list<{ id: string; roomId: string }>('members'))
        if (m.roomId === room.id) s.remove('members', m.id);
    };
    const received = await receiveRemoteMedia(
      engine,
      media,
      event,
      [{ url: 'https://cdn.discordapp.com/attachments/synthetic/input.png', name: 'file.png' }],
      async () => {
        clear();
        return new Response(png, { headers: { 'Content-Type': 'image/png' } });
      },
    );
    assert.equal(received.attachments.length, 0);
    assert.equal(s.list('media').length, 0);
    assert.equal(calls, 0);
    s.put('members', { id: 'membership', roomId: room.id, userId: actor });
    onPut = clear;
    let sends = 0;
    const result = await engine.receive(
      { ...event, eventId: 'generate', text: '풍경 그림 만들어줘' },
      async () => {
        sends++;
      },
    );
    assert.equal(result?.status, 'cancelled');
    assert.equal(sends, 0);
    assert.equal(s.list('media').length, 0);
    assert.equal(blobs.size, 0);
  } finally {
    await engine.shutdown();
    s.close();
  }
});
test('C143 deleting an input image during model generation cancels the pending result before dispatch', async () => {
  const s = new SqliteRepository();
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r)),
    blobs = new Map<string, Buffer>();
  const engine = new Engine(s, {
      name: 'spy',
      supportsVision: true,
      generate: async () => {
        entered();
        await gate;
        return { text: '분석 결과야.', tokens: 1 };
      },
    }),
    media = new MediaService(s, {
      name: 'mock',
      put: async (k, b) => {
        blobs.set(k, b);
      },
      get: async (k) => blobs.get(k)!,
      remove: async (k) => {
        blobs.delete(k);
      },
    });
  configureImages(engine, media, false, {});
  const event = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    senderId: 'u',
    roomId: 'r',
    eventId: 'pending',
    occurredAt: Date.now(),
    text: '이미지를 설명해줘',
  });
  try {
    const room = engine.roomFor(event),
      asset = await media.create('u', room.id, png, 'image/png', 'input');
    let sends = 0;
    const pending = engine.receive(
      { ...event, attachments: [{ id: asset.id, mime: asset.mime }] },
      async () => {
        sends++;
      },
    );
    await started;
    await media.delete('u', asset.id);
    release();
    assert.equal((await pending)?.status, 'cancelled');
    assert.equal(sends, 0);
  } finally {
    release();
    await engine.shutdown();
    s.close();
  }
});
