import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { OpenAITranscription, OpenAIRealtimeSpeech } from '../packages/providers/src/speech.js';
test('C53 STT uses multipart and separate credentials; realtime TTS emits a bounded WAV', async () => {
  const stt = new OpenAITranscription('synthetic-stt', 'test-transcribe', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-stt');
    assert.ok(init?.body instanceof FormData);
    assert.equal((init?.body as FormData).get('model'), 'test-transcribe');
    return Response.json({ text: 'recognized' });
  });
  assert.equal(await stt.transcribe(new Uint8Array([1, 2])), 'recognized');
  class Socket extends EventEmitter {
    send(raw: string) {
      const body = JSON.parse(raw);
      assert.deepEqual(body.response.output_modalities, ['audio']);
      queueMicrotask(() => {
        this.emit(
          'message',
          Buffer.from(
            JSON.stringify({
              type: 'response.output_audio.delta',
              delta: Buffer.from([0, 0, 0, 0]).toString('base64'),
            }),
          ),
        );
        this.emit(
          'message',
          Buffer.from(JSON.stringify({ type: 'response.done', response: { status: 'completed' } })),
        );
      });
    }
    close() {
      this.emit('close');
    }
  }
  const speech = new OpenAIRealtimeSpeech(
    'synthetic-tts',
    'test-realtime',
    'preset',
    (_url, key) => {
      assert.equal(key, 'synthetic-tts');
      const socket = new Socket();
      queueMicrotask(() => socket.emit('open'));
      return socket as never;
    },
  );
  const audio = await speech.synthesize('read exactly');
  assert.equal(Buffer.from(audio).toString('ascii', 0, 4), 'RIFF');
  assert.equal(audio.length, 48);
});
