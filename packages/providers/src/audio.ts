import { spawn, spawnSync } from 'node:child_process';
import type { AudioDecoder } from '../../core/src/speech.js';
export function wav(pcm: Uint8Array, rate = 16000, channels = 1) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, Buffer.from(pcm)]);
}
export class FfmpegDecoder implements AudioDecoder {
  readonly ready: boolean;
  constructor(private executable = 'ffmpeg') {
    this.ready =
      spawnSync(executable, ['-version'], { stdio: 'ignore', timeout: 3000 }).status === 0;
  }
  async decode(bytes: Uint8Array, mime: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (
      !this.ready ||
      bytes.length > 5 * 1024 * 1024 ||
      bytes.length < 12 ||
      !['audio/webm', 'audio/ogg', 'audio/wav', 'audio/mpeg', 'audio/mp4'].includes(
        mime.split(';')[0]!,
      )
    )
      throw Error('Unsupported or oversized audio');
    return new Promise<{ wav: Uint8Array; seconds: number }>((resolve, reject) => {
      const child = spawn(
        this.executable,
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          'pipe:0',
          '-vn',
          '-t',
          '61',
          '-f',
          's16le',
          '-ac',
          '1',
          '-ar',
          '16000',
          'pipe:1',
        ],
        { stdio: ['pipe', 'pipe', 'ignore'] },
      );
      const chunks: Buffer[] = [];
      let size = 0,
        finished = false;
      const clean = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      };
      const fail = () => {
        if (finished) return;
        finished = true;
        clean();
        child.kill('SIGKILL');
        reject(Error('Audio decode failed cancelled or exceeded sixty seconds'));
      };
      const abort = () => fail(),
        timeout = setTimeout(fail, 10000);
      signal?.addEventListener('abort', abort, { once: true });
      child.on('error', fail);
      child.stdin.on('error', () => {});
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 60 * 32000) {
          fail();
          return;
        }
        chunks.push(chunk);
      });
      child.on('close', (code) => {
        if (finished) return;
        if (code !== 0 || size < 2) {
          fail();
          return;
        }
        finished = true;
        clean();
        const pcm = Buffer.concat(chunks);
        resolve({ wav: wav(pcm), seconds: pcm.length / 32000 });
      });
      child.stdin.end(Buffer.from(bytes));
    });
  }
}
