import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { RevocationJournal, verifyJournal } from '../packages/storage/src/journal.js';
import { Backups, restoreBackup } from '../packages/storage/src/backup.js';
import { MediaService, LocalObjects } from '../packages/storage/src/media.js';
import { Engine } from '../packages/core/src/engine.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { Links } from '../packages/core/src/links.js';
import { incomingSchema, eventKey } from '../packages/core/src/types.js';
import type { Room } from '../packages/core/src/ports.js';
test('C57 restoring an older snapshot reapplies later deletion unlink expiry and transport shutdown', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nhs-backup-'));
  let now = 1000;
  const journal = new RevocationJournal(join(directory, 'revocations.jsonl'), () => now),
    store = new SqliteRepository(join(directory, 'source.sqlite'), journal),
    media = new MediaService(store, new LocalObjects(join(directory, 'media')), () => now),
    engine = new Engine(
      store,
      { name: 'fake', generate: async () => ({ text: 'reply.', tokens: 1 }) },
      { now: () => now },
    );
  store.put('users', { id: 'u', name: 'owner' });
  const e = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'source',
    occurredAt: now,
    text: '게임 이름 PRIVATE_CANARY',
  });
  await engine.receive(e);
  await engine.receive({ ...e, eventId: 'other', text: 'separate source' });
  const room = store.get<Room>('rooms', 'r')!,
    service = new MemoryService(store),
    ctx = { actorId: 'u', room, now, cap: 0 as const };
  const fact = service.propose(ctx, '게임 PRIVATE_CANARY', [eventKey(e) + ':user'], true);
  const expired = service.propose(ctx, 'expires soon', ['["web","local","other"]:user'], true);
  store.put('memories', { ...expired, expiresAt: 1100 });
  const removed = await media.create(
      'u',
      'r',
      Buffer.from('remove bytes'),
      'text/plain',
      'removed.txt',
      10000,
    ),
    kept = await media.create('u', 'r', Buffer.from('keep bytes'), 'text/plain', 'kept.txt', 10000);
  const links = new Links(store),
    issued = links.issue('u', 'discord', now),
    proof = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      roomId: 'dm',
      senderId: 'external',
      eventId: 'proof',
      occurredAt: now,
      text: 'proof',
    });
  links.verify(issued.code, proof, now);
  const active = links.confirm('u', issued.link.id, now);
  links.grant('u', fact.id, active.identityId!);
  store.put('sessions', { id: 'old-session', userId: 'u', expiresAt: 100000 });
  const backups = new Backups(store, media, join(directory, 'backups'), () => now),
    snapshot = await backups.create();
  now = 1200;
  service.delete({ ...ctx, now }, fact.id);
  await media.delete('u', removed.id);
  links.unlink('u', issued.link.id);
  assert.doesNotMatch(readFileSync(journal.file, 'utf8'), /PRIVATE_CANARY|remove bytes|keep bytes/);
  store.close();
  const destination = join(directory, 'restored');
  const result = await restoreBackup({
    directory: backups.path(snapshot.id),
    destination,
    latestJournal: journal.file,
    latestHead: journal.headFile,
    now,
  });
  assert.ok(result.replayedRestrictions > 0);
  const restored = new SqliteRepository(join(destination, 'nhs.sqlite'));
  assert.equal(restored.get('memories', fact.id), undefined);
  assert.equal(restored.get('memories', expired.id), undefined);
  assert.doesNotMatch(JSON.stringify(restored.list('turns')), /PRIVATE_CANARY/);
  assert.doesNotMatch(JSON.stringify(restored.list('inbox')), /PRIVATE_CANARY/);
  assert.equal(restored.get('media', removed.id), undefined);
  assert.ok(restored.get('media', kept.id));
  assert.equal(readFileSync(join(destination, 'media', kept.id), 'utf8'), 'keep bytes');
  assert.equal(readdirSync(join(destination, 'media')).length, 1);
  assert.equal(restored.list('sessions').length, 0);
  assert.equal(
    restored.get<{ id: string; active: boolean }>('identities', active.identityId!)?.active,
    false,
  );
  assert.ok(restored.list<{ id: string; active: boolean }>('grants').every((g) => !g.active));
  assert.equal(
    restored.get<{ id: string; enabled: boolean }>('settings', 'platform:discord')?.enabled,
    false,
  );
  restored.close();
  const original = readFileSync(journal.file, 'utf8');
  writeFileSync(journal.file, original + '{');
  assert.throws(() => verifyJournal(journal.file, journal.headFile), /truncated/);
  await assert.rejects(() =>
    restoreBackup({
      directory: backups.path(snapshot.id),
      destination: join(directory, 'bad-restore'),
      latestJournal: journal.file,
      latestHead: journal.headFile,
      now,
    }),
  );
  rmSync(directory, { recursive: true });
});
test('C57 seven-day retention removes only recognized expired backup directories', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nhs-retention-'));
  let now = 1000;
  const journal = new RevocationJournal(join(directory, 'revocations.jsonl'), () => now),
    store = new SqliteRepository(join(directory, 'state.sqlite'), journal),
    media = new MediaService(store, new LocalObjects(join(directory, 'media')), () => now),
    backups = new Backups(store, media, join(directory, 'backups'), () => now);
  await backups.create();
  now += 8 * 86400000;
  await backups.create();
  assert.equal((await backups.list()).length, 1);
  store.close();
  rmSync(directory, { recursive: true });
});
test('C57 access revocation survives a physical storage cleanup failure', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nhs-cleanup-')),
    journal = new RevocationJournal(join(directory, 'revocations.jsonl')),
    store = new SqliteRepository(':memory:', journal);
  store.put('rooms', { id: 'r', kind: 'personal', ownerId: 'u' });
  store.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  let attempts = 0;
  const backend = {
    name: 'mock-cloud',
    put: async () => {},
    get: async () => Buffer.from('private bytes'),
    remove: async () => {
      attempts++;
      throw Error('synthetic network failure');
    },
  };
  const media = new MediaService(store, backend);
  const file = await media.create(
    'u',
    'r',
    Buffer.from('private bytes'),
    'text/plain',
    'private.txt',
  );
  await media.delete('u', file.id);
  assert.equal(store.get('media', file.id), undefined);
  await assert.rejects(() => media.read('u', file.id));
  assert.equal(attempts, 1);
  await media.cleanupOrphans();
  assert.equal(attempts, 2);
  assert.ok(
    verifyJournal(journal.file, journal.headFile).rows.some(
      (r) => r.change.kind === 'remove' && r.change.id === file.id,
    ),
  );
  store.close();
  rmSync(directory, { recursive: true });
});
