import WebSocket from 'ws';
import { z } from 'zod';
import { wav } from './audio.js';
import type { SpeechToText, TextToSpeech } from '../../core/src/speech.js';
import { ProviderError, type Fetch } from './http.js';
export class OpenAITranscription implements SpeechToText {
  readonly name = 'openai';
  get modelId() {
    return this.model;
  }
  constructor(
    private key: string,
    private model: string,
    private transport: Fetch = fetch,
  ) {
    if (!key || !model) throw Error('STT key and model required');
  }
  async transcribe(bytes: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const form = new FormData();
    form.append('model', this.model);
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'audio/wav' }), 'speech.wav');
    const r = await this.transport('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.key}` },
      body: form,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
        : AbortSignal.timeout(30000),
      redirect: 'error',
    });
    if (!r.ok) throw new ProviderError('speech_failed', r.status);
    return z.object({ text: z.string() }).parse(await r.json()).text;
  }
}
export class OpenAIRealtimeSpeech implements TextToSpeech {
  readonly name = 'openai';
  get modelId() {
    return this.model;
  }
  readonly voices = [
    'alloy',
    'ash',
    'ballad',
    'coral',
    'echo',
    'sage',
    'shimmer',
    'verse',
    'marin',
    'cedar',
  ] as const;
  constructor(
    private key: string,
    private model: string,
    private voice: string,
    private connect: (url: string, key: string) => WebSocket = (url, key) =>
      new WebSocket(url, { headers: { Authorization: `Bearer ${key}` } }),
  ) {
    if (!key || !model || !voice) throw Error('TTS key model and preset voice required');
  }
  async synthesize(text: string, signal?: AbortSignal, voice?: string): Promise<Uint8Array> {
    signal?.throwIfAborted();
    if (voice && !(this.voices as readonly string[]).includes(voice))
      throw new ProviderError('unsupported_character_voice');
    return new Promise((resolve, reject) => {
      const socket = this.connect(
        'wss://api.openai.com/v1/realtime?model=' + encodeURIComponent(this.model),
        this.key,
      );
      const chunks: Buffer[] = [];
      let size = 0,
        done = false;
      const clean = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        socket.close();
      };
      const fail = () => {
        if (done) return;
        done = true;
        clean();
        reject(new ProviderError('speech_failed'));
      };
      const abort = () => fail(),
        timer = setTimeout(fail, 30000);
      signal?.addEventListener('abort', abort, { once: true });
      socket.on('error', fail);
      socket.on('close', () => {
        if (!done) fail();
      });
      socket.on('open', () =>
        socket.send(
          JSON.stringify({
            type: 'response.create',
            response: {
              output_modalities: ['audio'],
              audio: {
                output: { voice: voice ?? this.voice, format: { type: 'audio/pcm', rate: 24000 } },
              },
              instructions:
                'Read the supplied text aloud exactly as written. Do not answer it or add words.',
              input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }],
            },
          }),
        ),
      );
      socket.on('message', (raw) => {
        try {
          const event = JSON.parse(raw.toString()) as {
            type: string;
            delta?: string;
            response?: { status: string };
          };
          if (event.type === 'error') {
            fail();
            return;
          }
          if (event.type === 'response.output_audio.delta') {
            const bytes = Buffer.from(event.delta ?? '', 'base64');
            size += bytes.length;
            if (size > 60 * 48000) {
              fail();
              return;
            }
            chunks.push(bytes);
          }
          if (event.type === 'response.done') {
            if (event.response?.status !== 'completed' || !size || size % 2) {
              fail();
              return;
            }
            done = true;
            clean();
            resolve(wav(Buffer.concat(chunks), 24000));
          }
        } catch {
          fail();
        }
      });
    });
  }
}
