import { RevocationJournal } from '../../../packages/storage/src/journal.js';
import { Backups, expireRecords } from '../../../packages/storage/src/backup.js';
import { SpeechService } from '../../../packages/core/src/speech.js';
import { FfmpegDecoder } from '../../../packages/providers/src/audio.js';
import {
  OpenAITranscription,
  OpenAIRealtimeSpeech,
} from '../../../packages/providers/src/speech.js';
import { createObjects } from './storage-config.js';
import { configureImages } from './image-runtime.js';
import { MediaLinks } from '../../../packages/storage/src/media-links.js';
import { MediaService, LocalObjects } from '../../../packages/storage/src/media.js';
import { S3Objects } from '../../../packages/storage/src/s3.js';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { loadConfig } from './config.js';
import { Lifecycle } from './lifecycle.js';
import { createApp } from './app.js';
import { PlatformManager } from './platforms.js';
import { SqliteRepository } from '../../../packages/storage/src/index.js';
import { Engine } from '../../../packages/core/src/engine.js';
import { createProvider } from '../../../packages/providers/src/index.js';
import { GovernedProvider } from '../../../packages/providers/src/governance.js';
import { deliverReminder } from '../../../packages/core/src/reminders.js';
import { connectDiscord } from '../../../packages/adapters/src/discord/live.js';
import { InstagramWebhook } from '../../../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../../../packages/adapters/src/instagram/client.js';
import { InstagramAdapter } from '../../../packages/adapters/src/instagram/adapter.js';
export function start() {
  const config = loadConfig(),
    lifecycle = new Lifecycle();
  mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 });
  const setupFile = join(config.DATA_DIR, 'bootstrap-code');
  if (!existsSync(setupFile))
    writeFileSync(setupFile, randomBytes(32).toString('base64url'), { mode: 0o600 });
  const journal = new RevocationJournal(join(config.DATA_DIR, 'revocations.jsonl'));
  const store = new SqliteRepository(join(config.DATA_DIR, 'nhs.sqlite'), journal);
  const engine = new Engine(
    store,
    new GovernedProvider(createProvider(config), store, config.DAILY_CALLS),
    undefined,
    { historyLimit: config.HISTORY_LIMIT, ttlDays: config.MEMORY_TTL_DAYS },
  );
  const platforms = new PlatformManager(store);
  const csv = (key: string) =>
    new Set(
      (process.env[key] ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    );
  if (config.discord)
    platforms.register('discord', async () => {
      const c = await connectDiscord(
        engine,
        config.discord!,
        {
          guilds: csv('DISCORD_ALLOWED_GUILDS'),
          channels: csv('DISCORD_ALLOWED_CHANNELS'),
          dmUsers: csv('DISCORD_ALLOWED_DM_USERS'),
          admins: csv('DISCORD_ADMINS'),
          adminRoles: csv('DISCORD_ADMIN_ROLES'),
          voiceChannels: csv('DISCORD_ALLOWED_VOICE_CHANNELS'),
        },
        media,
        speech,
      );
      return { stop: c.stop, send: c.sendRoom };
    });
  const instagram = config.instagram
    ? new InstagramWebhook(
        store,
        process.env.META_APP_SECRET!,
        process.env.META_VERIFY_TOKEN!,
        new Set([process.env.INSTAGRAM_ACCOUNT_ID!]),
        () => platforms.enabled('instagram'),
      )
    : undefined;
  const instagramClients = config.instagram
    ? new Map([
        [
          process.env.INSTAGRAM_ACCOUNT_ID!,
          new InstagramClient(
            process.env.INSTAGRAM_ACCOUNT_ID!,
            process.env.META_ACCESS_TOKEN!,
            process.env.META_GRAPH_VERSION!,
          ),
        ],
      ])
    : new Map<string, InstagramClient>();
  const instagramAdapter = instagram
    ? new InstagramAdapter(engine, instagram, instagramClients)
    : undefined;
  if (instagramAdapter)
    platforms.register('instagram', async () => ({
      connection: 'configured-unverified',
      stop: () => {},
      send: async () => {
        throw Error('Unsolicited Instagram sends are disabled');
      },
    }));
  for (const [p, enabled] of [
    ['discord', process.env.DISCORD_ENABLED === 'true'],
    ['instagram', process.env.INSTAGRAM_ENABLED === 'true'],
  ] as const)
    if (!store.get('settings', 'platform:' + p))
      store.put('settings', { id: 'platform:' + p, enabled });
  void platforms.start();
  const { local: localObjects, selected: objects } = createObjects(config.DATA_DIR);
  const media = new MediaService(store, objects, undefined, [localObjects]);
  const mediaLinks = process.env.PUBLIC_MEDIA_BASE_URL?.startsWith('https://')
    ? new MediaLinks(media, process.env.PUBLIC_MEDIA_BASE_URL)
    : undefined;
  const instagramImages = Boolean(mediaLinks && process.env.INSTAGRAM_IMAGES_VERIFIED === 'true');
  const images = configureImages(engine, media, instagramImages);
  if (instagramAdapter) instagramAdapter.attachMedia(media, mediaLinks, instagramImages);
  const speechEnabled = process.env.VOICE_ENABLED === 'true';
  if (!store.get('settings', 'voice-enabled'))
    store.put('settings', { id: 'voice-enabled', value: speechEnabled });
  const speech = new SpeechService(
    store,
    new FfmpegDecoder(),
    process.env.STT_API_KEY && process.env.STT_MODEL
      ? new OpenAITranscription(process.env.STT_API_KEY, process.env.STT_MODEL)
      : undefined,
    process.env.TTS_API_KEY && process.env.TTS_MODEL && process.env.TTS_VOICE
      ? new OpenAIRealtimeSpeech(
          process.env.TTS_API_KEY,
          process.env.TTS_MODEL,
          process.env.TTS_VOICE,
        )
      : undefined,
  );
  const backups = new Backups(store, media, join(config.DATA_DIR, 'backups'));
  const { app, schedules } = createApp({
    backups,
    store,
    engine,
    speech,
    platforms,
    instagram,
    media,
    mediaLinks,
    images,
    setupToken: readFileSync(setupFile, 'utf8'),
    origin: process.env.WEB_ORIGIN ?? `http://${config.HOST}:${config.PORT}`,
  });
  const server = app.listen(config.PORT, config.HOST);
  const scheduleTimer = setInterval(
    () =>
      void schedules.tick(Date.now(), async (schedule, allowed) => {
        await deliverReminder(engine, schedule, allowed, (room, text) =>
          platforms.send(room, text, allowed),
        );
      }),
    1000,
  );
  const instagramTimer = setInterval(() => void instagramAdapter?.drain(), 500);
  const maintenance = async () => {
    try {
      expireRecords(store, Date.now());
      await media.sweep();
      const latest = (await backups.list())[0];
      if (store.list('users').length && (!latest || Date.now() - latest.createdAt >= 86400000))
        await backups.create();
    } catch {
      store.put('audit', {
        id: 'maintenance:' + Date.now(),
        category: 'maintenance_failed',
        at: Date.now(),
      });
    }
  };
  const maintenanceTimer = setInterval(() => void maintenance(), 60000);
  maintenanceTimer.unref();
  scheduleTimer.unref();
  instagramTimer.unref();
  lifecycle.onClose(async () => {
    clearInterval(maintenanceTimer);
    clearInterval(scheduleTimer);
    clearInterval(instagramTimer);
    await platforms.stop();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await engine.shutdown();
    engine.clearTemporary();
    media.clearTemporary();
    store.close();
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => void lifecycle.stop());
  return { app, server, lifecycle, engine, store };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
