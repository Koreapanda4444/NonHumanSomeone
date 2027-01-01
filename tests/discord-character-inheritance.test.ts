import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
import { SpeechService } from '../packages/core/src/speech.js';
import { VoiceRooms } from '../packages/core/src/voice-room.js';
import { DiscordSettings } from '../packages/adapters/src/discord/settings.js';
test('C169a removing a parent character override preserves an explicit child identity and its existing conversation segment', async () => {
  const s = new SqliteRepository(),
    seen: ModelInput[] = [],
    e = new Engine(s, {
      name: 'synthetic',
      generate: async (input) => {
        seen.push(input);
        return { text: '스레드 답변이야.', tokens: 1 };
      },
    }),
    catalog = new CharacterCatalog(s),
    settings = new DiscordSettings(s);
  try {
    for (const id of ['guild-guide', 'parent-guide', 'child-guide']) catalog.clone('heesu', id);
    settings.update('g', { characterId: 'guild-guide' });
    const event = incomingSchema.parse({
      platform: 'discord',
      accountId: 'bot',
      guildId: 'g',
      roomId: 'g:parent',
      threadId: 'child',
      senderId: 'u',
      eventId: 'one',
      occurredAt: Date.now(),
      mentioned: true,
      text: 'child-private-history',
    });
    const room = e.roomFor(event);
    settings.setChannel('g', 'parent', 'parent-guide');
    settings.setChannel('g', 'child', 'child-guide');
    const before = settings.apply(e.roomFor(event));
    await e.receive(event);
    settings.setChannel('g', 'parent', undefined);
    const after = settings.apply(e.roomFor(event));
    assert.equal(after.characterId, 'child-guide');
    assert.equal(after.segment, before.segment);
    await e.receive({ ...event, eventId: 'two', text: '이어서 설명해줘' });
    assert.match(JSON.stringify(seen.at(-1)), /child-private-history/);
  } finally {
    await e.shutdown();
    s.close();
  }
});
test('C169a native voice rooms apply current guild and voice-channel character assignments before each utterance', async () => {
  const s = new SqliteRepository(),
    seen: ModelInput[] = [],
    e = new Engine(s, {
      name: 'synthetic',
      generate: async (input) => {
        seen.push(input);
        return { text: '선택된 음성 캐릭터의 답변이야.', tokens: 1 };
      },
    }),
    catalog = new CharacterCatalog(s),
    settings = new DiscordSettings(s);
  let utterance = 0;
  s.put('settings', { id: 'voice-enabled', value: true });
  catalog.clone('heesu', 'guild-guide');
  catalog.clone('heesu', 'voice-guide');
  settings.update('g', { characterId: 'guild-guide' });
  settings.setChannel('g', 'v', 'voice-guide');
  const speech = new SpeechService(
    s,
    { ready: true, decode: async (wav) => ({ wav, seconds: 1 }) },
    { name: 'synthetic', transcribe: async () => '음성 질문 ' + ++utterance },
    { name: 'synthetic', synthesize: async () => new Uint8Array([1]) },
  );
  const voices = new VoiceRooms(
    e,
    speech,
    async () => ({ stop: () => {}, pause: () => {}, play: async () => {} }),
    async () => {},
    (event) => settings.apply(e.roomFor(event)),
  );
  try {
    await voices.start('g', 'v', 'bot', ['u']);
    await voices.consent('g', 'v', 'u');
    await voices.listen('g', 'u', new Uint8Array([1]));
    assert.equal(seen[0]!.context!.characterId, 'voice-guide');
    settings.setChannel('g', 'v', undefined);
    await voices.listen('g', 'u', new Uint8Array([1]));
    assert.equal(seen[1]!.context!.characterId, 'guild-guide');
    assert.doesNotMatch(JSON.stringify(seen[1]!.messages), /음성 질문 1/);
  } finally {
    await voices.stopAll();
    await e.shutdown();
    s.close();
  }
});
