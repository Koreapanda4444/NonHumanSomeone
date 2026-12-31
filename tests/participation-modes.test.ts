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
test('C69 thread overrides inherit back to channel and guild without escaping upper stops or crossing accounts', async () => {
  const store = new SqliteRepository(),
    engine = new Engine(store, new MockProvider(), { now: () => 1000 }),
    modes = new ParticipationModes(store);
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    guildId: 'g',
    roomId: 'g:c',
    senderId: 'u',
    eventId: 'seed',
    occurredAt: 1000,
    direct: false,
    text: 'test',
  });
  const channel = engine.roomFor(event),
    thread = engine.roomFor({ ...event, threadId: 't' }),
    other = engine.roomFor({ ...event, guildId: 'other', roomId: 'other:c' }),
    otherAccount = engine.roomFor({ ...event, accountId: 'other-bot', threadId: 't' });
  try {
    modes.setGuild('g', 'MENTION');
    assert.deepEqual(modes.resolve(thread), { mode: 'MENTION', source: 'guild' });
    assert.equal(modes.resolve(other).mode, 'LEGACY');
    modes.setRoom(channel, 'CONVERSATION');
    assert.equal(modes.resolve(thread).source, 'parent');
    assert.equal(modes.resolve(otherAccount).source, 'guild');
    modes.setRoom(thread, 'ALWAYS');
    assert.equal(modes.resolve(thread).mode, 'ALWAYS');
    modes.resetRoom(thread);
    assert.deepEqual(modes.resolve(thread), { mode: 'CONVERSATION', source: 'parent' });
    const before = store.get<typeof thread>('rooms', thread.id)!.policyVersion;
    modes.setRoom(channel, 'OFF');
    assert.ok(store.get<typeof thread>('rooms', thread.id)!.policyVersion > before);
    modes.setRoom(thread, 'ALWAYS');
    assert.deepEqual(modes.resolve(thread), { mode: 'OFF', source: 'parent' });
    modes.setRoom(channel, 'MENTION');
    modes.setGuild('g', 'OFF');
    assert.equal(modes.resolve(thread).source, 'guild');
    modes.setGuild('g', 'AUTO');
    store.put('settings', { id: 'discord-guild:g', mode: 'AUTO', disabled: true });
    assert.equal(modes.resolve(thread).source, 'guild_stop');
    store.put('settings', { id: 'discord-guild:g', mode: 'AUTO' });
    store.put('settings', { id: 'platform:discord', enabled: false });
    assert.equal(modes.resolve(thread).source, 'platform_stop');
    store.put('settings', { id: 'platform:discord', enabled: true });
    modes.resetRoom(thread);
    modes.resetRoom(channel);
    modes.setGuild('g', undefined);
    assert.equal(modes.resolve(thread).mode, 'LEGACY');
  } finally {
    await engine.shutdown();
    store.close();
  }
});
