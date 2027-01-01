import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { SpeechService } from '../packages/core/src/speech.js';
import { VoiceRooms, type VoiceJoin, type VoiceHandle } from '../packages/core/src/voice-room.js';
const wait = async (check: () => boolean) => {
  const until = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > until) throw Error('Synthetic voice condition timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};
function fixture(join?: (options: VoiceJoin) => Promise<VoiceHandle>) {
  const s = new SqliteRepository();
  s.put('settings', { id: 'voice-enabled', value: true });
  const order: number[] = [],
    joins: VoiceJoin[] = [];
  let generated = 0,
    plays = 0,
    stops = 0,
    pauses = 0;
  const e = new Engine(s, {
      name: 'synthetic',
      generate: async () => {
        generated++;
        return { text: '음성 시험 답변이야.', tokens: 1 };
      },
    }),
    speech = new SpeechService(
      s,
      { ready: true, decode: async (wav) => ({ wav, seconds: 1 }) },
      {
        name: 'synthetic',
        transcribe: async (bytes) => {
          order.push(bytes[0]!);
          return '발화 ' + bytes[0];
        },
      },
      { name: 'synthetic', synthesize: async () => new Uint8Array([9]) },
    );
  const voices = new VoiceRooms(e, speech, async (options) => {
    joins.push(options);
    return join
      ? join(options)
      : {
          stop: () => {
            stops++;
          },
          pause: () => {
            pauses++;
          },
          stopPlayback: () => {
            pauses++;
          },
          play: async () => {
            plays++;
          },
        };
  });
  return {
    s,
    e,
    speech,
    voices,
    order,
    joins,
    get generated() {
      return generated;
    },
    get plays() {
      return plays;
    },
    get stops() {
      return stops;
    },
    get pauses() {
      return pauses;
    },
    close: async () => {
      await voices.stopAll();
      await e.shutdown();
      s.close();
    },
  };
}
test('C171 actual voice service reserves utterance order at speaking start, even when decoding completes in reverse', async () => {
  const f = fixture();
  try {
    await f.voices.start('g', 'v', 'bot', ['a', 'b']);
    await f.voices.consent('g', 'v', 'a');
    assert.equal(f.joins.length, 0);
    await f.voices.consent('g', 'v', 'b');
    const native = f.joins[0]!;
    const first = native.onSpeaking!('a')!,
      second = native.onSpeaking!('b')!;
    assert.equal(typeof first, 'function');
    assert.equal(typeof second, 'function');
    second(new Uint8Array([2]));
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(f.order, []);
    first(new Uint8Array([1]));
    first(new Uint8Array([99]));
    await wait(() => f.plays === 2);
    assert.deepEqual(f.order, [1, 2]);
    assert.equal(f.generated, 2);
    assert.equal(f.s.list('media').length, 0);
  } finally {
    await f.close();
  }
});
test('C171 barge-in cancels in-progress AI playback and the next speaker continues once', async () => {
  let entered = false,
    played = 0,
    interrupted = 0;
  const f = fixture(async () => ({
    stop: () => {},
    pause: () => {},
    stopPlayback: () => {
      interrupted++;
    },
    play: async (_bytes, signal) => {
      played++;
      if (played === 1) {
        entered = true;
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) return reject(Error('cancelled'));
          signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true });
        });
      }
    },
  }));
  try {
    await f.voices.start('g', 'v', 'bot', ['a', 'b']);
    await f.voices.consent('g', 'v', 'a');
    await f.voices.consent('g', 'v', 'b');
    const first = f.voices.listen('g', 'a', new Uint8Array([1]));
    await wait(() => entered);
    const finish = f.joins[0]!.onSpeaking!('b')!;
    assert.ok(finish);
    finish(new Uint8Array([2]));
    await first;
    await wait(() => played === 2);
    await f.e.drain();
    assert.equal(interrupted, 1);
    assert.deepEqual(f.order, [1, 2]);
    assert.equal(
      f.e.store
        .list<{ id: string; status: string; role: string }>('turns')
        .filter((t) => t.role === 'assistant' && t.status === 'sent').length,
      1,
    );
  } finally {
    await f.close();
  }
});
test('C171 revocation, newcomer and disconnect block capture and late STT; reconnect requires fresh unanimous consent', async () => {
  const f = fixture();
  let release!: () => void,
    started = false;
  f.speech.stt!.transcribe = async () => {
    started = true;
    await new Promise<void>((r) => (release = r));
    return '늦게 도착한 철회된 음성';
  };
  try {
    await f.voices.start('g', 'v', 'bot', ['a']);
    await f.voices.consent('g', 'v', 'a');
    const work = f.voices.listen('g', 'a', new Uint8Array([1])).catch(() => {});
    await wait(() => started);
    f.voices.withdraw('g', 'v', 'a');
    release();
    await work;
    assert.equal(f.generated, 0);
    assert.equal(f.joins[0]!.canCapture('a'), false);
    f.speech.stt!.transcribe = async () => '새로운 유효 음성';
    await f.voices.consent('g', 'v', 'a');
    assert.equal(f.joins.length, 2);
    f.voices.members('g', ['a', 'b']);
    assert.equal(f.voices.snapshot('g')!.state, 'paused');
    await f.voices.listen('g', 'b', new Uint8Array([2]));
    assert.equal(f.generated, 0);
    await f.voices.consent('g', 'v', 'b');
    assert.equal(f.joins.length, 3);
    f.joins[2]!.onDisconnect!();
    assert.equal(f.voices.snapshot('g')!.consented, 0);
    await f.voices.consent('g', 'v', 'a');
    assert.equal(f.joins.length, 3);
    await f.voices.consent('g', 'v', 'b');
    assert.equal(f.joins.length, 4);
    await f.voices.listen('g', 'b', new Uint8Array([3]));
    assert.equal(f.generated, 1);
    const pending = f.joins[3]!.onSpeaking!('a');
    assert.ok(pending);
    await f.voices.stopAll();
    pending!(new Uint8Array([4]));
    assert.equal(f.voices.snapshot('g'), undefined);
    assert.equal(f.generated, 1);
  } finally {
    await f.close();
  }
});
test('C171 failed join can be retried and a late join after stop is closed without starting capture', async () => {
  let count = 0,
    release!: () => void,
    lateStops = 0;
  const f = fixture(async () => {
    if (++count === 1) throw Error('synthetic join failure');
    await new Promise<void>((r) => (release = r));
    return {
      stop: () => {
        lateStops++;
      },
      pause: () => {},
      play: async () => {},
    };
  });
  try {
    await f.voices.start('g', 'v', 'bot', ['a']);
    await assert.rejects(() => f.voices.consent('g', 'v', 'a'));
    assert.equal(f.voices.snapshot('g')!.state, 'paused');
    const joining = f.voices.consent('g', 'v', 'a');
    await wait(() => Boolean(release));
    await f.voices.stop('g');
    release();
    await joining;
    assert.equal(lateStops, 1);
    assert.equal(f.voices.snapshot('g'), undefined);
    assert.equal(f.generated, 0);
  } finally {
    await f.close();
  }
});
