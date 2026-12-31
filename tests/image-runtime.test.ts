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
