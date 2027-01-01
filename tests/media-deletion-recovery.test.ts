import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRepository, tables } from '../packages/storage/src/index.js';
import { Engine, type Turn } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { MediaService } from '../packages/storage/src/media.js';
import { configureImages } from '../apps/server/src/image-runtime.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { incomingSchema, eventKey } from '../packages/core/src/types.js';
import { RevocationJournal, verifyJournal } from '../packages/storage/src/journal.js';
import { applyRestriction } from '../packages/storage/src/backup.js';
test('C143b source deletion redacts native receipts and late image states and remains redacted after restrictive recovery', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-media-revoke-')),
    journal = new RevocationJournal(join(dir, 'journal')),
    store = new SqliteRepository(':memory:', journal),
    old = new SqliteRepository(),
    engine = new Engine(store, new MockProvider());
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  const media = new MediaService(store, {
    name: 'mock',
    put: async () => {},
    get: async () => Buffer.alloc(0),
    remove: async () => {},
  });
  configureImages(
    engine,
    media,
    true,
    {
      IMAGE_PROVIDER: 'openai',
      IMAGE_MODEL: 'synthetic',
      OPENAI_IMAGE_API_KEY: 'synthetic',
      IMAGE_ENABLED: 'true',
    },
    async () => {
      entered();
      await gate;
      return Response.json({
        data: [{ b64_json: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64') }],
      });
    },
  );
  const e = incomingSchema.parse({
      platform: 'instagram',
      accountId: 'bot',
      senderId: 'u',
      roomId: 'u',
      eventId: 'source',
      occurredAt: Date.now(),
      text: 'PRIVATE_CANARY 풍경 그림 만들어줘',
    }),
    key = eventKey(e);
  store.put('inbox', {
    id: 'instagram-webhook:' + key,
    event: e,
    status: 'received',
    remoteAttachments: [
      { url: 'https://scontent.cdninstagram.com/PRIVATE_CANARY', name: 'PRIVATE_CANARY' },
    ],
  });
  try {
    const pending = engine.receive(e);
    await ready;
    for (const table of tables) for (const row of store.list(table)) old.put(table, row);
    const room = engine.roomFor(e);
    new MemoryService(store).invalidate(room.id, [key + ':user'], 'removed-source', Date.now());
    release();
    const result = await pending;
    assert.equal(result?.deleted, true);
    assert.equal(result?.status, 'cancelled');
    assert.equal(JSON.stringify(store.list('inbox')).includes('PRIVATE_CANARY'), false);
    assert.equal(store.get<Turn>('turns', key + ':assistant')?.deleted, true);
    for (const row of verifyJournal(journal.file, journal.headFile).rows)
      applyRestriction(old, row.change);
    assert.equal(JSON.stringify(old.list('inbox')).includes('PRIVATE_CANARY'), false);
    assert.equal(old.get<Turn>('turns', key + ':assistant')?.deleted, true);
    assert.equal(store.list('media').length, 0);
  } finally {
    release();
    await engine.shutdown();
    store.close();
    old.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('C143b deleted generated-image sources revoke access immediately and physical cleanup removes their objects', async () => {
  const store = new SqliteRepository(),
    blobs = new Map<string, Buffer>(),
    media = new MediaService(store, {
      name: 'mock',
      put: async (k, b) => {
        blobs.set(k, b);
      },
      get: async (k) => blobs.get(k)!,
      remove: async (k) => {
        blobs.delete(k);
      },
    });
  store.put('rooms', { id: 'r', kind: 'personal' });
  store.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  store.put('turns', { id: 'source', roomId: 'r', expiresAt: Date.now() + 100000 });
  try {
    const a = await media.create(
      'u',
      'r',
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      'image/png',
      'generated',
      100000,
      { requestId: 'request', rootRequestId: 'request', sourceTurnId: 'source' },
    );
    store.put('turns', {
      id: 'source',
      roomId: 'r',
      deleted: true,
      expiresAt: Date.now() + 100000,
    });
    assert.throws(() => media.metadata('u', a.id));
    await media.sweep();
    assert.equal(store.list('media').length, 0);
    assert.equal(blobs.size, 0);
  } finally {
    store.close();
  }
});
