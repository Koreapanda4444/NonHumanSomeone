import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../packages/core/src/engine.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { MemoryIndex } from '../packages/core/src/embeddings.js';
import { SqliteRepository, tables } from '../packages/storage/src/index.js';
import { RevocationJournal, verifyJournal } from '../packages/storage/src/journal.js';
import { applyRestriction } from '../packages/storage/src/backup.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { scopeFor } from '../packages/core/src/scopes.js';
test('C126 deleting memory removes vectors/topics and pending replies, and restrictive recovery does not resurrect them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-vector-revoke-')),
    journal = new RevocationJournal(join(dir, 'journal')),
    store = new SqliteRepository(':memory:', journal),
    old = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    sends = 0;
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r)),
    engine = new Engine(
      store,
      {
        name: 'held',
        generate: async () => {
          entered();
          await gate;
          return { text: 'PRIVATE_CANARY', tokens: 1 };
        },
      },
      { now: () => 100 },
    ),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'one',
      occurredAt: 100,
      text: '게임 기억 알려줘',
    }),
    room = engine.roomFor(e),
    ctx = { actorId: 'u', room, now: 100, cap: 0 as const };
  store.put('memories', {
    id: 'fact',
    ownerId: 'u',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    rating: 0,
    expiresAt: 1000,
    status: 'approved',
    text: '게임 PRIVATE_CANARY',
    sourceIds: [],
    createdAt: 1,
    pinned: false,
    kind: 'fact',
    keywords: ['게임'],
  });
  store.put('settings', { id: 'memory-vector:fact', memoryId: 'fact', vector: [1, 0] });
  store.put('settings', {
    id: 'actor-interaction:synthetic',
    actorId: 'u',
    roomId: 'r',
    topics: ['PRIVATE_CANARY'],
  });
  for (const table of tables) for (const row of store.list(table)) old.put(table, row);
  try {
    const work = engine.receive(e, async () => {
      sends++;
    });
    await ready;
    new MemoryService(store).delete(ctx, 'fact');
    release();
    assert.equal((await work)!.status, 'cancelled');
    assert.equal(sends, 0);
    assert.equal(store.get('settings', 'memory-vector:fact'), undefined);
    assert.equal(
      store
        .list<{ id: string; topics?: string[] }>('settings')
        .some((row) => row.topics?.includes('PRIVATE_CANARY')),
      false,
    );
    for (const row of verifyJournal(journal.file, journal.headFile).rows)
      applyRestriction(old, row.change);
    assert.equal(old.get('memories', 'fact'), undefined);
    assert.equal(old.get('settings', 'memory-vector:fact'), undefined);
    assert.equal(old.get('settings', 'actor-interaction:synthetic'), undefined);
  } finally {
    release();
    await engine.shutdown();
    store.close();
    old.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('C126 permission withdrawal during embedding prevents late index writes', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(
      store,
      { name: 'unused', generate: async () => ({ text: 'unused', tokens: 0 }) },
      { now: () => 100 },
    ),
    e = incomingSchema.parse({
      platform: 'web',
      accountId: 'local',
      senderId: 'u',
      roomId: 'r',
      eventId: 'x',
      occurredAt: 100,
      text: 'x',
    }),
    room = engine.roomFor(e);
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    ready = new Promise<void>((r) => (entered = r));
  store.put('settings', { id: 'local-embeddings', value: { enabled: true } });
  store.put('memories', {
    id: 'fact',
    ownerId: 'u',
    scopeId: scopeFor(room),
    characterId: 'heesu',
    rating: 0,
    expiresAt: 1000,
    status: 'approved',
    text: '기억',
    sourceIds: [],
    createdAt: 1,
    pinned: false,
    kind: 'fact',
    keywords: [],
  });
  try {
    const index = new MemoryIndex(
        store,
        {
          name: 'fake',
          model: 'm',
          version: 'v',
          embed: async () => {
            entered();
            await gate;
            return [[1, 0]];
          },
        },
        { now: () => 100 },
      ),
      job = index.reindex({ actorId: 'u', room, now: 100, cap: 0 });
    await ready;
    for (const member of store.list('members')) store.remove('members', member.id);
    release();
    assert.equal((await job).indexed, 0);
    assert.equal(store.get('settings', 'memory-vector:fact'), undefined);
  } finally {
    release();
    await engine.shutdown();
    store.close();
  }
});
