import { prepareAttachments } from '../apps/server/src/attachments.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MediaService, type ObjectBackend } from '../packages/storage/src/media.js';
import { Engine } from '../packages/core/src/engine.js';
import { configureImages } from '../apps/server/src/image-runtime.js';
import { incomingSchema } from '../packages/core/src/types.js';
import type { Room } from '../packages/core/src/ports.js';
import { MockProvider } from '../packages/providers/src/mock.js';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
test('C137 unsupported vision, declared MIME mismatch, late expiry and membership withdrawal prevent image transmission', async () => {
  const s = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(s, provider);
  let at = 1000;
  let onRead = () => {};
  const blobs = new Map<string, Buffer>();
  const backend: ObjectBackend = {
    name: 'mock',
    put: async (k, b) => {
      blobs.set(k, b);
    },
    get: async (k) => {
      onRead();
      return blobs.get(k)!;
    },
    remove: async (k) => {
      blobs.delete(k);
    },
  };
  const media = new MediaService(s, backend, () => at);
  configureImages(engine, media, false, {});
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'one',
    occurredAt: Date.now(),
    text: 'hi',
  });
  try {
    await engine.receive(e);
    const r = s.list<Room>('rooms')[0]!,
      a = await media.create('u', r.id, png, 'image/png', 'a');
    const event = { ...e, attachments: [{ id: a.id, mime: 'image/png' }] };
    const blocked = await engine.options.prepare!(event, 'u', r);
    assert.match(blocked.blocked!, /이미지 지원/);
    assert.equal(provider.calls, 1);
    const mismatch = await engine.options.prepare!(
      { ...event, attachments: [{ id: a.id, mime: 'image/jpeg' }] },
      'u',
      r,
    );
    assert.match(mismatch.blocked!, /형식/);
    onRead = () => {
      at = a.expiresAt;
    };
    assert.match((await prepareAttachments(media, event, 'u', r, true)).blocked!, /만료/);
    at = 1000;
    onRead = () => {
      for (const m of s.list<{ id: string }>('members')) s.remove('members', m.id);
    };
    await assert.rejects(media.read('u', a.id), /Forbidden/);
  } finally {
    await engine.shutdown();
    s.close();
  }
});
test('C138 two-image order is explicit, one bad file blocks the batch, limits and cancellation happen before model use', async () => {
  const { prepareAttachments } = await import('../apps/server/src/attachments.js');
  const s = new SqliteRepository(),
    engine = new Engine(s, new MockProvider()),
    blobs = new Map<string, Buffer>();
  const backend: ObjectBackend = {
    name: 'mock',
    put: async (k, b) => {
      blobs.set(k, b);
    },
    get: async (k) => blobs.get(k)!,
    remove: async () => {},
  };
  const media = new MediaService(s, backend);
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'start',
    occurredAt: Date.now(),
    text: '두 번째 이미지와 첫 번째를 비교해줘',
  });
  try {
    await engine.receive(e);
    const room = s.list<Room>('rooms')[0]!,
      a = await media.create('u', room.id, png, 'image/png', 'A'),
      b = await media.create(
        'u',
        room.id,
        Buffer.concat([png, Buffer.from('b')]),
        'image/png',
        'B',
      ),
      event = {
        ...e,
        attachments: [
          { id: b.id, mime: 'image/png' },
          { id: a.id, mime: 'image/png' },
        ],
      };
    const prepared = await prepareAttachments(media, event, 'u', room, true);
    assert.equal(
      prepared.media[0]?.data,
      Buffer.concat([png, Buffer.from('b')]).toString('base64'),
    );
    assert.match(prepared.text, /Image 1: attachment 1, name "B"/);
    const failed = await prepareAttachments(
      media,
      { ...event, attachments: [event.attachments[0]!, { id: 'missing', mime: 'image/png' }] },
      'u',
      room,
      true,
    );
    assert.equal(failed.media.length, 0);
    assert.match(failed.blocked!, /첨부 2/);
    assert.match(
      (
        await prepareAttachments(
          media,
          { ...event, attachments: Array(5).fill(event.attachments[0]) },
          'u',
          room,
          true,
        )
      ).blocked!,
      /최대 4/,
    );
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(prepareAttachments(media, event, 'u', room, true, abort.signal), {
      name: 'AbortError',
    });
  } finally {
    await engine.shutdown();
    s.close();
  }
});
