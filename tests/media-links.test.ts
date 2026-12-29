import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { LocalObjects, MediaService } from '../packages/storage/src/media.js';
import { MediaLinks } from '../packages/storage/src/media-links.js';
import { permissionChange } from '../packages/core/src/links.js';
test('C52 scoped public media tokens expire and permission revocation immediately invalidates them', async () => {
  const s = new SqliteRepository(),
    dir = mkdtempSync(join(tmpdir(), 'nhs-share-'));
  let now = 100;
  const media = new MediaService(s, new LocalObjects(dir), () => now);
  s.put('rooms', { id: 'r', kind: 'personal' });
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const file = await media.create('u', 'r', Buffer.from('safe text'), 'text/plain', 'file.txt');
  const links = new MediaLinks(media, 'https://public.example', () => now);
  const url = new URL(links.issue('u', file.id, 1)),
    token = url.pathname.split('/').at(-1)!;
  assert.equal((await links.read(file.id, token)).bytes.toString(), 'safe text');
  permissionChange(s);
  await assert.rejects(() => links.read(file.id, token));
  const again = new URL(links.issue('u', file.id, 1)).pathname.split('/').at(-1)!;
  now += 1000;
  await assert.rejects(() => links.read(file.id, again));
  assert.throws(() => new MediaLinks(media, 'http://unsafe.example'));
  s.close();
  rmSync(dir, { recursive: true });
});
