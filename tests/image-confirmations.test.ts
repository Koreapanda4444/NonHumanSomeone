import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { LocalObjects, MediaService } from '../packages/storage/src/media.js';
import { MediaLinks } from '../packages/storage/src/media-links.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { ImageController } from '../packages/core/src/images.js';
import { actorFor } from '../packages/core/src/scopes.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { DiscordAdapter } from '../packages/adapters/src/discord/adapter.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
for (const platform of ['discord', 'instagram'] as const)
  test(`C63 ${platform} image confirmations are scoped single-use and expire without model charges`, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nhs-confirm-')),
      store = new SqliteRepository(),
      provider = new MockProvider();
    let now = 1000,
      generated = 0,
      imageSends = 0;
    const engine = new Engine(store, provider, { now: () => now }),
      media = new MediaService(store, new LocalObjects(directory), () => now);
    store.put('settings', { id: 'images-enabled', value: true });
    const images = new ImageController(
      store,
      {
        name: 'synthetic',
        generate: async () => {
          generated++;
          return { bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), mime: 'image/png' };
        },
      },
      async (actor, room, bytes, mime) =>
        (await media.create(actor, room.id, Buffer.from(bytes), mime, 'image.png')).id,
      () => now,
    );
    engine.options.image = (event, room, signal) =>
      images.handle({
        actorId: actorFor(store, event),
        room,
        text: event.text,
        confirmed: event.imageConfirmed,
        cap: 0,
        platform,
        deliverySupported: true,
        signal,
      });
    const discord = new DiscordAdapter(
      engine,
      {
        guilds: new Set(['g']),
        channels: new Set(['c']),
        dmUsers: new Set(),
        admins: new Set(),
        adminRoles: new Set(),
      },
      0,
      media,
    );
    const instagram = new InstagramAdapter(
      engine,
      new InstagramWebhook(
        store,
        'synthetic',
        'verify',
        new Set(['bot']),
        () => true,
        () => now,
      ),
      new Map([
        [
          'bot',
          new InstagramClient('bot', 'synthetic', 'v99.0', async (_url, init) => {
            const body = JSON.parse(String(init?.body));
            if (body.message?.attachment) imageSends++;
            return Response.json({ message_id: 'remote' });
          }),
        ],
      ]),
    );
    instagram.attachMedia(
      media,
      new MediaLinks(media, 'https://media.example.invalid', () => now),
      true,
    );
    const send = (text: string, id: string, user = 'u', mentioned = false) =>
      platform === 'discord'
        ? discord.handle({
            id,
            accountId: 'bot',
            senderId: user,
            bot: false,
            guildId: 'g',
            channelId: 'c',
            text,
            mentioned,
            send: async () => 'remote',
            sendFiles: async () => {
              imageSends++;
              return 'remote-file';
            },
          })
        : instagram.handle(
            incomingSchema.parse({
              platform,
              accountId: 'bot',
              roomId: 'u',
              senderId: user,
              eventId: id,
              occurredAt: now,
              text,
            }),
          );
    try {
      const proposal = await send('고양이 사진 한 장', 'proposal', 'u', true);
      assert.equal(proposal && typeof proposal !== 'string' ? proposal.status : undefined, 'sent');
      await send('아마도', 'uncertain');
      assert.equal(generated, 0);
      assert.equal(provider.calls, 0);
      if (platform === 'discord') {
        await send('응', 'other', 'other');
        assert.equal(generated, 0);
        assert.equal(provider.calls, 0);
      }
      await send('응', 'yes');
      assert.equal(generated, 1);
      assert.equal(imageSends, 1);
      assert.equal(provider.calls, 0);
      await send('응', 'again');
      assert.equal(generated, 1);
      await send('고양이 사진 한 장', 'cancel-proposal', 'u', true);
      await send('취소', 'cancel');
      await send('응', 'after-cancel');
      assert.equal(generated, 1);
      assert.equal(provider.calls, 0);
      await send('고양이 사진 한 장', 'expire-proposal', 'u', true);
      now += 120000;
      await send('응', 'expired');
      assert.equal(generated, 1);
      assert.equal(provider.calls, 0);
    } finally {
      discord.stop();
      await engine.shutdown();
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
