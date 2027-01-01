import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository, tables } from '../packages/storage/src/index.js';
import { RevocationJournal } from '../packages/storage/src/journal.js';
import { MediaService, LocalObjects } from '../packages/storage/src/media.js';
import { Backups, restoreBackup } from '../packages/storage/src/backup.js';
import { Engine } from '../packages/core/src/engine.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { MemoryIndex } from '../packages/core/src/embeddings.js';
import { Links } from '../packages/core/src/links.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
import { incomingSchema, eventKey } from '../packages/core/src/types.js';
import type { Room } from '../packages/core/src/ports.js';
test('C180 reopening the v0.1-compatible current database is idempotent and never broadens unset participation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-db-upgrade-')),
    path = join(dir, 'nhs.sqlite');
  try {
    let store = new SqliteRepository(path);
    store.put('users', { id: 'u', name: 'synthetic' });
    const engine = new Engine(store, {
      name: 'unused',
      generate: async () => ({ text: 'unused', tokens: 0 }),
    });
    const room = engine.roomFor(
      incomingSchema.parse({
        platform: 'web',
        accountId: 'local',
        senderId: 'u',
        roomId: 'existing',
        eventId: 'e',
        occurredAt: 1000,
        text: 'old',
      }),
    );
    const before = JSON.stringify(tables.map((t) => [t, store.list(t)]));
    await engine.shutdown();
    store.close();
    for (let iteration = 0; iteration < 3; iteration++) {
      store = new SqliteRepository(path);
      store.migrate();
      assert.equal(JSON.stringify(tables.map((t) => [t, store.list(t)])), before);
      assert.deepEqual(new ParticipationModes(store).resolve(room), {
        mode: 'LEGACY',
        source: 'legacy',
      });
      assert.deepEqual(
        store.db
          .prepare('SELECT version FROM migrations')
          .all()
          .map((r) => r.version),
        [1],
      );
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test('C180 real snapshot plus latest restrictions excludes deleted source, memory, vectors, files, grants and temporary state after restart and reindex', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-recovery-integrated-'));
  let now = 1000;
  const journal = new RevocationJournal(join(dir, 'revocations.jsonl'), () => now),
    store = new SqliteRepository(join(dir, 'nhs.sqlite'), journal),
    media = new MediaService(store, new LocalObjects(join(dir, 'media')), () => now),
    engine = new Engine(
      store,
      { name: 'recovery-mock', generate: async () => ({ text: '일반 응답.', tokens: 1 }) },
      { now: () => now },
    );
  let sourceClosed = false;
  let restored: SqliteRepository | undefined;
  const embedding = {
    name: 'synthetic',
    model: 'synthetic',
    version: '1',
    embed: async (texts: string[]) => texts.map(() => [1, 0]),
  };
  try {
    store.put('users', { id: 'u', name: 'synthetic' });
    const event = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'source',
      occurredAt: now,
      text: '게임 ERASED_CANARY',
    });
    await engine.receive(event);
    await engine.receive({ ...event, eventId: 'kept', text: '게임 남길 사실' });
    let room = store.get<Room>('rooms', 'r')!;
    const service = new MemoryService(store),
      ctx = { actorId: 'u', room, now, cap: 0 as const };
    const removed = service.propose(ctx, event.text, [eventKey(event) + ':user'], true),
      kept = service.propose(
        ctx,
        '게임 남길 사실',
        [eventKey({ ...event, eventId: 'kept' }) + ':user'],
        true,
      );
    store.put('settings', { id: 'local-embeddings', value: { enabled: true } });
    assert.equal(
      (await new MemoryIndex(store, embedding, { now: () => now }).reindex(ctx)).indexed,
      2,
    );
    const deletedFile = await media.create(
        'u',
        'r',
        Buffer.from('ERASED_FILE'),
        'text/plain',
        'deleted.txt',
        10000,
      ),
      keptFile = await media.create('u', 'r', Buffer.from('kept'), 'text/plain', 'kept.txt', 10000);
    const links = new Links(store),
      proof = links.issue('u', 'discord', now);
    links.verify(
      proof.code,
      incomingSchema.parse({
        ...event,
        platform: 'discord',
        accountId: 'bot',
        senderId: 'external',
        roomId: 'dm',
        eventId: 'proof',
      }),
      now,
    );
    const linked = links.confirm('u', proof.link.id, now);
    links.grant('u', kept.id, linked.identityId!);
    const temporary = engine.roomFor({ ...event, roomId: 'temp', eventId: 'temp' });
    store.put('rooms', { ...temporary, kind: 'temporary' });
    await engine.receive({ ...event, roomId: 'temp', eventId: 'temp', text: 'TEMP_CANARY' });
    engine.clearTemporary('u');
    await engine.drain();
    assert.equal(engine.turns('temp').length, 0);
    const backups = new Backups(store, media, join(dir, 'backups'), () => now),
      snapshot = await backups.create();
    now = 1200;
    room = store.get<Room>('rooms', 'r')!;
    service.delete({ ...ctx, room, now }, removed.id);
    await media.delete('u', deletedFile.id);
    links.unlink('u', proof.link.id);
    await engine.shutdown();
    store.close();
    sourceClosed = true;
    const destination = join(dir, 'restored');
    await restoreBackup({
      directory: backups.path(snapshot.id),
      destination,
      latestJournal: journal.file,
      latestHead: journal.headFile,
      now,
    });
    restored = new SqliteRepository(join(destination, 'nhs.sqlite'));
    for (const table of tables)
      assert.doesNotMatch(
        JSON.stringify(restored.list(table)),
        /ERASED_CANARY|TEMP_CANARY|ERASED_FILE/,
        table,
      );
    assert.equal(restored.get('memories', removed.id), undefined);
    assert.equal(restored.get('settings', 'memory-vector:' + removed.id), undefined);
    assert.equal(restored.get('media', deletedFile.id), undefined);
    assert.deepEqual(readdirSync(join(destination, 'media')), [keptFile.id]);
    assert.equal(readFileSync(join(destination, 'media', keptFile.id), 'utf8'), 'kept');
    assert.ok(restored.get('memories', kept.id));
    assert.equal(
      restored.get<{ id: string; active: boolean }>('identities', linked.identityId!)?.active,
      false,
    );
    assert.ok(restored.list<{ id: string; active: boolean }>('grants').every((g) => !g.active));
    assert.equal(
      restored.get<{ id: string; status: string }>('links', linked.id)?.status,
      'revoked',
    );
    const newContext = { ...ctx, room: restored.get<Room>('rooms', 'r')!, now };
    const index = new MemoryIndex(restored, embedding, { now: () => now });
    index.clear(newContext);
    assert.equal((await index.reindex(newContext)).indexed, 1);
    assert.equal(index.status(newContext).indexed, 1);
    assert.equal(restored.get('settings', 'memory-vector:' + removed.id), undefined);
    assert.doesNotMatch(
      JSON.stringify(await index.search(newContext, '게임')),
      /ERASED|TEMP_CANARY/,
    );
    restored.close();
    restored = undefined;
    const reopened = new SqliteRepository(join(destination, 'nhs.sqlite'));
    try {
      assert.equal(reopened.get('memories', removed.id), undefined);
      assert.equal(reopened.get('settings', 'memory-vector:' + removed.id), undefined);
    } finally {
      reopened.close();
    }
  } finally {
    if (!sourceClosed) {
      await engine.shutdown();
      store.close();
    }
    restored?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
