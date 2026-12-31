import type { Room } from '../packages/core/src/ports.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { actorFor } from '../packages/core/src/scopes.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
import { ParticipationPreferences } from '../packages/core/src/participation-preferences.js';
import { RevocationJournal, verifyJournal } from '../packages/storage/src/journal.js';
import { applyRestriction } from '../packages/storage/src/backup.js';
import { httpFixture } from './http-helper.js';
const base = incomingSchema.parse({
  platform: 'discord',
  accountId: 'bot',
  guildId: 'g',
  roomId: 'g:c',
  senderId: 'u',
  eventId: 'seed',
  occurredAt: 1000,
  direct: false,
  text: '게임 질문',
});
test('C75 personal refusals dominate channel AUTO and lower grants while direct requests remain available', async () => {
  const store = new SqliteRepository(),
    provider = new MockProvider();
  let evaluations = 0;
  const engine = new Engine(
    store,
    provider,
    { now: () => 1000 },
    {
      autonomy: {
        evaluate: () => {
          evaluations++;
          return { action: 'reply', reasonCode: 'synthetic_join' };
        },
      },
    },
  );
  const room = engine.roomFor(base),
    preferences = new ParticipationPreferences(store),
    actor = actorFor(store, base);
  new ParticipationModes(store).setRoom(room, 'AUTO');
  try {
    preferences.set(actor, room, 'guild', false);
    preferences.set(actor, room, 'room', true);
    await engine.receive({ ...base, eventId: 'declined' });
    assert.equal(evaluations, 0);
    assert.equal(provider.calls, 0);
    await engine.receive({ ...base, eventId: 'direct', mentioned: true });
    assert.equal(evaluations, 0);
    assert.equal(provider.calls, 1);
    preferences.set(actor, room, 'guild', undefined);
    await engine.receive({ ...base, eventId: 'automatic' });
    assert.equal(evaluations, 1);
    assert.equal(provider.calls, 2);
    preferences.set(actor, room, 'global', false);
    preferences.set(actor, room, 'guild', true);
    assert.equal(preferences.status(actor, room).automatic, false);
    assert.equal(preferences.status('other-user', room).automatic, true);
    const thread = engine.roomFor({ ...base, threadId: 't' });
    assert.equal(preferences.status(actor, thread).automatic, false);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C75 opting out during generation cancels a delayed automatic send', async () => {
  const store = new SqliteRepository();
  let release!: () => void,
    entered!: () => void,
    sends = 0;
  const gate = new Promise<void>((r) => {
      release = r;
    }),
    ready = new Promise<void>((r) => {
      entered = r;
    });
  const engine = new Engine(
    store,
    {
      name: 'held',
      generate: async () => {
        entered();
        await gate;
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => 1000 },
    { autonomy: { evaluate: () => ({ action: 'reply', reasonCode: 'synthetic' }) } },
  );
  const room = engine.roomFor(base);
  new ParticipationModes(store).setRoom(room, 'AUTO');
  try {
    const work = engine.receive(base, async () => {
      sends++;
    });
    await ready;
    new ParticipationPreferences(store).set(actorFor(store, base), room, 'room', false);
    release();
    assert.equal((await work)?.status, 'cancelled');
    assert.equal(sends, 0);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C75 preference APIs change only the authenticated user and deny invisible rooms', async (t) => {
  const f = await httpFixture(t);
  const owner = (
    await f.request('/session/setup', 'POST', {
      name: 'owner',
      password: 'synthetic-passphrase',
      setupToken: 'synthetic-setup',
    })
  ).body;
  const room = (await f.request('/rooms', 'POST', { name: 'group', kind: 'group' })).body;
  assert.equal(
    (await f.request(`/rooms/${room.id}/participation/preference`, 'PATCH', { automatic: false }))
      .body.automatic,
    false,
  );
  assert.equal(
    (
      await f.request(`/rooms/${room.id}/participation/preference`, 'PATCH', {
        automatic: true,
        actorId: 'other',
      })
    ).status,
    400,
  );
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(other.id).token;
  assert.equal(
    (await f.request(`/rooms/${room.id}/participation/preference`, 'GET', undefined, cookie))
      .status,
    404,
  );
  await f.request(`/rooms/${room.id}/members`, 'POST', { userId: other.id });
  assert.equal(
    (await f.request(`/rooms/${room.id}/participation/preference`, 'GET', undefined, cookie)).body
      .automatic,
    true,
  );
  assert.equal(
    new ParticipationPreferences(f.store).status(
      owner.id,
      f.store.get<Room>('rooms', String(room.id))!,
    ).automatic,
    false,
  );
});
test('C75 opt-outs replay into older snapshots as restrictive metadata without message text', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'nhs-pref-journal-')),
    journal = new RevocationJournal(join(directory, 'revocations.jsonl')),
    store = new SqliteRepository(join(directory, 'db.sqlite'), journal);
  const engine = new Engine(store, new MockProvider(), { now: () => 1000 });
  const room = engine.roomFor(base),
    actor = actorFor(store, base);
  try {
    new ParticipationPreferences(store).set(actor, room, 'room', false);
    const restrictions = verifyJournal(journal.file, journal.headFile)
      .rows.map((r) => r.change)
      .filter((r) => r.kind === 'participation');
    assert.equal(restrictions.length, 1);
    const restored = new SqliteRepository();
    try {
      for (const restriction of restrictions) applyRestriction(restored, restriction);
      assert.equal(new ParticipationPreferences(restored).status(actor, room).automatic, false);
    } finally {
      restored.close();
    }
  } finally {
    await engine.shutdown();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
test('C75 linking an identity never silently removes its existing participation refusal', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider());
  const room = engine.roomFor(base),
    preferences = new ParticipationPreferences(store),
    external = actorFor(store, base);
  try {
    preferences.set(external, room, 'guild', false);
    store.put('identities', { id: external, userId: 'verified-owner', active: true });
    assert.equal(preferences.status('verified-owner', room).automatic, false);
    preferences.set('verified-owner', room, 'room', true);
    assert.equal(preferences.status('verified-owner', room).automatic, false);
    preferences.set('verified-owner', room, 'guild', true);
    assert.equal(preferences.status('verified-owner', room).automatic, true);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
