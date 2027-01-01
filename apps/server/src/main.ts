import { ModelRequests } from '../../../packages/core/src/model-requests.js';
import { BudgetService } from '../../../packages/core/src/budgets.js';
import { configuredModels } from './model-runtime.js';
import { compatibleConnectionSchema } from '../../../packages/core/src/compatible-models.js';
import { ollamaConnectionSchema } from '../../../packages/core/src/local-models.js';
import { ModelCatalog } from '../../../packages/core/src/models.js';
import { configuredEmbedding } from './embedding-runtime.js';
import { acquireDataLock } from './data-lock.js';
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
export async function start(runtime: { connectDiscord?: typeof connectDiscord } = {}) {
  const config = loadConfig(),
    lifecycle = new Lifecycle();
  let detachSignals = () => {};
  lifecycle.onClose(() => detachSignals());
  const release = await acquireDataLock(config.DATA_DIR);
  lifecycle.onClose(release);
  try {
    mkdirSync(config.DATA_DIR, { recursive: true, mode: 0o700 });
    const setupFile = join(config.DATA_DIR, 'bootstrap-code');
    if (!existsSync(setupFile))
      writeFileSync(setupFile, randomBytes(32).toString('base64url'), { mode: 0o600 });
    const journal = new RevocationJournal(join(config.DATA_DIR, 'revocations.jsonl'));
    const store = new SqliteRepository(join(config.DATA_DIR, 'nhs.sqlite'), journal);
    lifecycle.onClose(() => store.close());
    for (const value of [
      { id: 'server-timezone', value: config.SERVER_TIMEZONE },
      { id: 'generation', maxTokens: config.MAX_TOKENS },
      { id: 'usage-limits', dailyCalls: config.DAILY_CALLS },
      {
        id: 'default-style',
        value: {
          ...(process.env.REPLY_STYLE ? { length: config.REPLY_STYLE } : {}),
          ...(process.env.AGE_RELATION ? { relation: config.AGE_RELATION } : {}),
        },
      },
    ])
      if (!store.get('settings', value.id)) store.put('settings', value);
    if (!store.get('settings', 'ollama-connection'))
      store.put('settings', {
        id: 'ollama-connection',
        value: ollamaConnectionSchema.parse({
          endpoint: config.OLLAMA_ENDPOINT,
          model: process.env.OLLAMA_MODEL || undefined,
          vision: config.provider === 'ollama' ? config.vision : false,
        }),
      });
    if (
      config.COMPATIBLE_ENDPOINT &&
      process.env.COMPATIBLE_MODEL &&
      !store.get('settings', 'compatible-connection')
    )
      store.put('settings', {
        id: 'compatible-connection',
        value: compatibleConnectionSchema.parse({
          endpoint: config.COMPATIBLE_ENDPOINT,
          model: process.env.COMPATIBLE_MODEL,
          stream: config.compatibleStream,
        }),
      });
    new BudgetService(store).recover();
    new ModelRequests(store).recover();
    const engine = new Engine(store, configuredModels(store, config), undefined, {
      historyLimit: config.HISTORY_LIMIT,
      ttlDays: config.MEMORY_TTL_DAYS,
      embeddings: () => configuredEmbedding(store),
    });
    new ModelCatalog(store).syncText(engine.provider);
    lifecycle.onClose(() => engine.shutdown());
    lifecycle.abort.signal.addEventListener('abort', () => engine.beginShutdown(), { once: true });
    const platforms = new PlatformManager(store, (platform) => engine.cancelPlatform(platform));
    lifecycle.abort.signal.addEventListener(
      'abort',
      () => {
        void platforms.stop();
      },
      { once: true },
    );
    lifecycle.onClose(() => platforms.stop());
    const csv = (key: string) =>
      new Set(
        (process.env[key] ?? '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      );
    if (config.discord)
      platforms.register('discord', async (signal) => {
        const c = await (runtime.connectDiscord ?? connectDiscord)(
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
          signal,
        );
        return {
          get connection() {
            return c.client.isReady() ? 'connected' : 'reconnecting';
          },
          stop: c.stop,
          send: c.sendRoom,
        };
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
    let instagramAdapter: InstagramAdapter | undefined;
    if (instagram)
      platforms.register('instagram', async (signal) => {
        signal.throwIfAborted();
        const adapter = new InstagramAdapter(engine, instagram, instagramClients);
        adapter.attachMedia(media, mediaLinks, instagramImages);
        instagramAdapter = adapter;
        const stop = () => adapter.stop();
        signal.addEventListener('abort', stop, { once: true });
        return {
          connection: 'configured-unverified',
          stop: async () => {
            signal.removeEventListener('abort', stop);
            await adapter.stopAndDrain();
          },
          send: async () => {
            throw Error('Unsolicited Instagram sends are disabled');
          },
        };
      });
    for (const [p, enabled] of [
      ['discord', process.env.DISCORD_ENABLED === 'true'],
      ['instagram', process.env.INSTAGRAM_ENABLED === 'true'],
    ] as const)
      if (!store.get('settings', 'platform:' + p))
        store.put('settings', { id: 'platform:' + p, enabled });

    const { local: localObjects, selected: objects } = createObjects(config.DATA_DIR);
    const media = new MediaService(store, objects, undefined, [localObjects]);
    const mediaLinks = process.env.PUBLIC_MEDIA_BASE_URL?.startsWith('https://')
      ? new MediaLinks(media, process.env.PUBLIC_MEDIA_BASE_URL)
      : undefined;
    const instagramImages = Boolean(mediaLinks && process.env.INSTAGRAM_IMAGES_VERIFIED === 'true');
    const images = configureImages(
      engine,
      media,
      (event) => instagramAdapter?.canSendImages(event) ?? false,
    );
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
    const shutdown = () => {
      void lifecycle.stop().catch(() => {
        console.error('NHS shutdown failed');
        process.exitCode = 1;
      });
    };
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, shutdown);
    detachSignals = () => {
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.off(signal, shutdown);
    };
    await lifecycle.track(platforms.start());
    lifecycle.abort.signal.throwIfAborted();
    const { app, schedules } = createApp({
      signal: lifecycle.abort.signal,
      track: (job) => lifecycle.track(job),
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
    const running = new Set<string>();
    const background = (name: string, work: () => Promise<unknown>) => {
      if (lifecycle.abort.signal.aborted || running.has(name)) return;
      running.add(name);
      void lifecycle
        .track(work())
        .catch(() => {
          if (!lifecycle.abort.signal.aborted)
            store.put('audit', {
              id: name + ':' + Date.now(),
              category: name + '_failed',
              at: Date.now(),
            });
        })
        .finally(() => running.delete(name));
    };
    const scheduleTimer = setInterval(
      () =>
        background('schedules', () =>
          schedules.tick(Date.now(), async (schedule, allowed) => {
            await deliverReminder(
              engine,
              schedule,
              () => !lifecycle.abort.signal.aborted && allowed(),
              (room, text) =>
                platforms.send(room, text, () => !lifecycle.abort.signal.aborted && allowed()),
            );
          }),
        ),
      1000,
    );
    const instagramTimer = setInterval(() => {
      const currentInstagram = instagramAdapter;
      if (currentInstagram) background('instagram', () => currentInstagram.drain());
    }, 500);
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
    const maintenanceTimer = setInterval(() => background('maintenance', maintenance), 60000);
    maintenanceTimer.unref();
    scheduleTimer.unref();
    instagramTimer.unref();
    const quiesce = () => {
      clearInterval(maintenanceTimer);
      clearInterval(scheduleTimer);
      clearInterval(instagramTimer);
      server.closeAllConnections();
      server.close();
    };
    lifecycle.abort.signal.addEventListener('abort', quiesce, { once: true });
    lifecycle.onClose(() => {
      quiesce();
      media.clearTemporary();
    });
    await new Promise<void>((resolve, reject) => {
      if (server.listening) return resolve();
      server.once('listening', resolve);
      server.once('error', reject);
    });
    return { app, server, lifecycle, engine, store };
  } catch (error) {
    await lifecycle.stop();
    throw error;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') return;
    console.error('NHS startup failed; check configuration, data lock and file permissions');
    process.exitCode = 1;
  });
}
