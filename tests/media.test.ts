import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MediaService, LocalObjects } from '../packages/storage/src/media.js';
test('C50 local media enforces owner expiry type and temporary memory-only storage', async () => {
  const s = new SqliteRepository(),
    dir = mkdtempSync(join(tmpdir(), 'nhs-media-'));
  let now = 100;
  const media = new MediaService(s, new LocalObjects(dir), () => now);
  s.put('rooms', { id: 'r', kind: 'personal' });
  s.put('rooms', { id: 'temp', kind: 'temporary' });
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  s.put('members', { id: 't', roomId: 'temp', userId: 'u' });
  const file = await media.create(
    'u',
    'r',
    Buffer.from('safe text'),
    'text/plain',
    'note.txt',
    100,
  );
  assert.equal((await media.read('u', file.id)).bytes.toString(), 'safe text');
  await assert.rejects(() => media.read('other', file.id));
  await assert.rejects(() =>
    media.create('u', 'r', Buffer.from('<html>'), 'image/png', 'fake.png'),
  );
  assert.throws(() => new LocalObjects(dir).path('../escape'));
  await media.create('u', 'temp', Buffer.from('ephemeral'), 'text/plain', 'temp.txt');
  assert.equal(s.list('media').length, 1);
  assert.equal(readdirSync(dir).length, 1);
  media.clearTemporary('u');
  now = 200;
  await assert.rejects(() => media.read('u', file.id));
  await media.sweep();
  assert.equal(readdirSync(dir).length, 0);
  s.close();
  rmSync(dir, { recursive: true });
});
