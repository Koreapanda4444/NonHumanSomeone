import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { LocalObjects, MediaService } from '../packages/storage/src/media.js';
import { configureImages } from '../apps/server/src/image-runtime.js';
for (const kind of ['openai', 'gemini'] as const)
  test(`C64 ${kind} image credentials prefer dedicated keys and ignore empty or whitespace values`, async () => {
    for (const [dedicated, general, expected] of [
      ['  synthetic-image  ', 'synthetic-general', 'synthetic-image'],
      ['', 'synthetic-general', 'synthetic-general'],
      ['  ', ' synthetic-general ', 'synthetic-general'],
      [' ', '', undefined],
    ] as const) {
      const directory = mkdtempSync(join(tmpdir(), 'nhs-image-key-')),
        store = new SqliteRepository(),
        text = new MockProvider(),
        engine = new Engine(store, text);
      let requests = 0;
      try {
        const env: NodeJS.ProcessEnv = {
          IMAGE_PROVIDER: kind,
          IMAGE_MODEL: 'synthetic-image',
          IMAGE_ENABLED: 'true',
          [kind.toUpperCase() + '_IMAGE_API_KEY']: dedicated,
          [kind.toUpperCase() + '_API_KEY']: general,
        };
        const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
        const configured = configureImages(
          engine,
          new MediaService(store, new LocalObjects(directory)),
          false,
          env,
          async (_url, init) => {
            requests++;
            assert.equal(
              new Headers(init?.headers).get(
                kind === 'openai' ? 'Authorization' : 'x-goog-api-key',
              ),
              kind === 'openai' ? 'Bearer ' + expected : expected,
            );
            return Response.json(
              kind === 'openai'
                ? { data: [{ b64_json: png }] }
                : {
                    candidates: [
                      {
                        content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] },
                      },
                    ],
                  },
            );
          },
        );
        assert.equal(Boolean(configured.provider), Boolean(expected));
        const event = incomingSchema.parse({
          platform: 'web',
          accountId: 'local',
          roomId: 'r',
          senderId: 'u',
          eventId: 'image',
          occurredAt: Date.now(),
          text: '고양이 그림 그려줘',
        });
        assert.equal((await engine.receive(event))?.status, 'sent');
        assert.equal(requests, expected ? 1 : 0);
        assert.equal(text.calls, 0);
        assert.equal(
          (await engine.receive({ ...event, eventId: 'text', text: '안녕' }))?.status,
          'sent',
        );
        assert.equal(text.calls, 1);
      } finally {
        await engine.shutdown();
        store.close();
        rmSync(directory, { recursive: true, force: true });
      }
    }
  });
test('C141 image provider model options and limit are independent from text settings and persist without diagnostic calls', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider());
  const objects = new Map<string, Buffer>();
  let calls = 0;
  try {
    const media = new MediaService(store, {
        name: 'mock',
        put: async (k, b) => {
          objects.set(k, b);
        },
        get: async (k) => objects.get(k)!,
        remove: async () => {},
      }),
      env = {
        IMAGE_PROVIDER: 'openai',
        IMAGE_MODEL: 'image-a',
        OPENAI_IMAGE_API_KEY: 'synthetic-image',
        GEMINI_IMAGE_API_KEY: 'synthetic-other',
      };
    const c = configureImages(engine, media, false, env, async () => {
      calls++;
      return Response.json({
        data: [{ b64_json: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64') }],
      });
    });
    const selected = {
      provider: 'openai',
      model: 'image-b',
      format: 'png',
      size: '1024x1024',
      dailyLimit: 2,
    };
    c.management!.read();
    assert.equal(calls, 0);
    assert.throws(() => c.management!.update({ ...selected, format: 'webp' }), /Unsupported/);
    assert.equal(calls, 0);
    c.management!.update(selected);
    assert.equal(c.provider?.model, 'image-b');
    assert.equal(c.dailyLimit, 2);
    assert.equal(engine.provider.name, 'mock');
    assert.equal(store.get('settings', 'generation'), undefined);
    const restored = configureImages(engine, media, false, env);
    assert.equal(restored.management!.read().current.model, 'image-b');
    assert.equal(restored.dailyLimit, 2);
    assert.equal(restored.management!.read().providers.find((p) => p.name === 'gemini')?.model, '');
    assert.equal(calls, 0);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C143a persisted disabled image selection remains disabled after restart despite configured environment credentials', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider()),
    env = {
      IMAGE_PROVIDER: 'openai',
      IMAGE_MODEL: 'synthetic',
      OPENAI_IMAGE_API_KEY: 'synthetic',
      IMAGE_ENABLED: 'true',
    };
  const media = new MediaService(store, {
    name: 'mock',
    put: async () => {},
    get: async () => Buffer.alloc(0),
    remove: async () => {},
  });
  let calls = 0;
  const transport: typeof fetch = async () => {
    calls++;
    throw Error('must not call');
  };
  try {
    const first = configureImages(engine, media, false, env, transport);
    assert.equal(first.provider?.name, 'openai');
    first.management!.update({
      provider: 'disabled',
      model: '',
      format: 'auto',
      size: 'auto',
      dailyLimit: 3,
    });
    const after = configureImages(engine, media, false, env, transport);
    assert.equal(after.provider, undefined);
    assert.equal(after.dailyLimit, 3);
    assert.equal(
      store.get<{ id: string; configured: boolean }>('settings', 'image-runtime')?.configured,
      false,
    );
    const event = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'disabled-after-restart',
      occurredAt: Date.now(),
      text: '풍경 그림 만들어줘',
    });
    assert.match((await engine.receive(event))!.text, /꺼져/);
    assert.equal(calls, 0);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
