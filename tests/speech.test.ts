import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { FfmpegDecoder, wav } from '../packages/providers/src/audio.js';
import { SpeechService } from '../packages/core/src/speech.js';
import type { Room } from '../packages/core/src/ports.js';
test('C53 bounded audio decoding and STT leave no raw audio or transcript in storage', async () => {
  const decoder = new FfmpegDecoder();
  assert.ok(decoder.ready);
  const s = new SqliteRepository();
  s.put('settings', { id: 'voice-enabled', value: true });
  const room: Room = {
    id: 'r',
    name: 'x',
    ownerId: 'u',
    kind: 'personal',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  };
  s.put('rooms', room);
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const input = wav(new Uint8Array(32000));
  let calls = 0;
  const speech = new SpeechService(
    s,
    decoder,
    {
      name: 'fake',
      transcribe: async () => {
        calls++;
        return 'TRANSCRIPT_CANARY';
      },
    },
    { name: 'fake', synthesize: async () => input },
  );
  assert.equal((await speech.transcribe('u', room, input, 'audio/wav')).text, 'TRANSCRIPT_CANARY');
  assert.equal(calls, 1);
  assert.equal(s.list('media').length, 0);
  assert.equal(s.list('turns').length, 0);
  assert.doesNotMatch(JSON.stringify(s.list('usage')), /TRANSCRIPT_CANARY/);
  assert.ok((await speech.synthesize('u', room, 'read this')).length > 44);
  await assert.rejects(() => decoder.decode(wav(new Uint8Array(61 * 32000)), 'audio/wav'));
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(() => decoder.decode(input, 'audio/wav', abort.signal));
  s.close();
});
