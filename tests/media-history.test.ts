import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { MediaService } from '../packages/storage/src/media.js';
import { MediaLinks } from '../packages/storage/src/media-links.js';
import type { Room } from '../packages/core/src/ports.js';
test('C140 image history preserves request provenance, scopes counts, expires previews and revokes already issued links', async (t) => {
  let media!: MediaService,
    now = Date.now();
  const blobs = new Map<string, Buffer>();
  const f = await httpFixture(t, (store) => {
    media = new MediaService(
      store,
      {
        name: 'mock',
        put: async (k, b) => {
          blobs.set(k, b);
        },
        get: async (k) => blobs.get(k)!,
        remove: async (k) => {
          blobs.delete(k);
        },
      },
      () => now,
    );
    return { media, now: () => now };
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const u = f.store.list<{ id: string }>('users')[0]!.id,
    room = (await f.request('/rooms', 'POST', { name: 'gallery', kind: 'personal' })).body as Room,
    png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  f.store.put('turns', { id: 'request:assistant', roomId: room.id, expiresAt: now + 100000 });
  const a = await media.create(u, room.id, png, 'image/png', 'generated-image', 10000, {
    requestId: 'request',
    rootRequestId: 'root',
    sourceTurnId: 'request:assistant',
  });
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  let result = await f.request('/rooms/' + room.id + '/media');
  assert.equal(result.body.total, 1);
  assert.equal(result.body.items[0].sourceTurnId, 'request:assistant');
  assert.equal(result.body.items[0].key, undefined);
  assert.equal(
    (
      await f.request(
        '/rooms/' + room.id + '/media',
        'GET',
        undefined,
        'nhs=' + f.auth.session(other.id).token,
      )
    ).status,
    404,
  );
  const links = new MediaLinks(media, 'https://public.example', () => now),
    token = new URL(links.issue(u, a.id)).pathname.split('/').at(-1)!;
  assert.equal((await links.read(a.id, token)).bytes.length, 8);
  assert.equal((await f.request('/media/' + a.id, 'PATCH', { expiresAt: now + 1000 })).status, 200);
  now += 1001;
  assert.equal((await f.request('/rooms/' + room.id + '/media')).body.total, 0);
  await assert.rejects(links.read(a.id, token));
  const b = await media.create(u, room.id, png, 'image/png', 'second');
  const token2 = new URL(links.issue(u, b.id)).pathname.split('/').at(-1)!;
  assert.equal((await f.request('/media/' + b.id, 'DELETE')).status, 200);
  await assert.rejects(links.read(b.id, token2));
  assert.equal(blobs.has(b.id), false);
  const temporary = (await f.request('/rooms', 'POST', { name: 'temporary', kind: 'temporary' }))
    .body as Room;
  await media.create(u, temporary.id, png, 'image/png', 'private');
  assert.equal(media.list(u, temporary.id).total, 0);
  assert.equal(
    f.store.list<{ id: string; roomId: string }>('media').some((m) => m.roomId === temporary.id),
    false,
  );
});
