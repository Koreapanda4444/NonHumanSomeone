import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { incomingSchema } from '../packages/core/src/types.js';
import {
  ParticipationModes,
  participationModeSchema,
} from '../packages/core/src/participation-modes.js';
test('C68 five validated modes persist while untouched rooms retain legacy behavior', async () => {
  const data = mkdtempSync(join(tmpdir(), 'nhs-modes-')),
    database = join(data, 'state.sqlite');
  let store = new SqliteRepository(database);
  const engine = new Engine(store, new MockProvider(), { now: () => 1000 });
  const room = engine.roomFor(
    incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      roomId: 'g:c',
      guildId: 'g',
      senderId: 'u',
      eventId: 'seed',
      direct: false,
      occurredAt: 1000,
      text: 'ordinary',
    }),
  );
  const service = new ParticipationModes(store);
  assert.equal(service.read(room), undefined);
  assert.equal(store.get('settings', 'participation-mode:' + room.id), undefined);
  assert.equal(
    await engine.receive(
      incomingSchema.parse({
        platform: 'discord',
        accountId: 'bot',
        roomId: 'g:c',
        guildId: 'g',
        senderId: 'u',
        eventId: 'ordinary',
        direct: false,
        occurredAt: 1000,
        text: '희수야',
      }),
    ),
    undefined,
  );
  for (const mode of ['OFF', 'MENTION', 'CONVERSATION', 'AUTO', 'ALWAYS']) {
    assert.equal(service.setRoom(room, mode).mode, mode);
    assert.equal(service.read(room)?.mode, mode);
  }
  const before = store.get('rooms', room.id);
  assert.throws(() => service.setRoom(room, 'NAME'));
  assert.deepEqual(store.get('rooms', room.id), before);
  assert.equal(service.read(room)?.mode, 'ALWAYS');
  assert.throws(() => participationModeSchema.parse('always'));
  await engine.shutdown();
  store.close();
  store = new SqliteRepository(database);
  try {
    assert.equal(new ParticipationModes(store).read(room)?.mode, 'ALWAYS');
  } finally {
    store.close();
    rmSync(data, { recursive: true, force: true });
  }
});
