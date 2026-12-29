import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { SpeechService } from '../packages/core/src/speech.js';
import { VoiceRooms } from '../packages/core/src/voice-room.js';
test('C54 voice captures only unanimous consent pauses on a new member and preserves utterance order', async () => {
  const store = new SqliteRepository();
  store.put('settings', { id: 'voice-enabled', value: true });
  let stt = 0,
    joined = 0,
    played = 0,
    paused = 0;
  const order: number[] = [];
  const engine = new Engine(store, {
    name: 'fake',
    generate: async () => ({ text: 'voice reply.', tokens: 1 }),
  });
  const speech = new SpeechService(
    store,
    { ready: true, decode: async (bytes) => ({ wav: bytes, seconds: 1 }) },
    {
      name: 'fake',
      transcribe: async () => {
        stt++;
        order.push(stt);
        return 'hello';
      },
    },
    { name: 'fake', synthesize: async () => new Uint8Array([1, 2]) },
  );
  const voices = new VoiceRooms(engine, speech, async () => {
    joined++;
    return {
      stop: () => {},
      pause: () => {
        paused++;
      },
      play: async () => {
        played++;
      },
    };
  });
  await voices.start('g', 'v', 'bot', ['a', 'b']);
  await voices.listen('g', 'a', new Uint8Array([1]));
  assert.equal(stt, 0);
  await voices.consent('g', 'v', 'a');
  assert.equal(joined, 0);
  await voices.consent('g', 'v', 'b');
  assert.equal(joined, 1);
  await Promise.all([
    voices.listen('g', 'a', new Uint8Array([1])),
    voices.listen('g', 'b', new Uint8Array([2])),
  ]);
  assert.deepEqual(order, [1, 2]);
  assert.equal(played, 2);
  voices.members('g', ['a', 'b', 'c']);
  assert.equal(voices.snapshot('g')?.state, 'paused');
  assert.ok(paused);
  await voices.listen('g', 'c', new Uint8Array([3]));
  assert.equal(stt, 2);
  await voices.consent('g', 'v', 'c');
  assert.equal(joined, 2);
  await voices.stopAll();
  assert.equal(store.list('media').length, 0);
  store.close();
});
