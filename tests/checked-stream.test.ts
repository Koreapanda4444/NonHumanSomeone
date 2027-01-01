import test from 'node:test';
import assert from 'node:assert/strict';
import { GovernedProvider } from '../packages/providers/src/governance.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CompatibleProvider } from '../packages/providers/src/compatible.js';
import { compatibleConnectionSchema } from '../packages/core/src/compatible-models.js';
import type { ModelInput, TextProvider } from '../packages/core/src/types.js';
const input: ModelInput = {
  streaming: true,
  system: 'rules',
  messages: [{ role: 'user', content: '인사' }],
  maxTokens: 40,
};
test('C160 governance consumes actual deltas once, checks the complete reply and never calls a typing simulator', async () => {
  const store = new SqliteRepository();
  let normal = 0,
    streams = 0,
    closed = 0;
  const progress: number[] = [];
  const raw: TextProvider = {
    name: 'actual-stream',
    supportsStreaming: true,
    async generate() {
      normal++;
      throw Error('Must stream');
    },
    async *stream() {
      streams++;
      try {
        yield { sequence: 1, text: '반가' };
        yield { sequence: 1, text: '반가' };
        yield { sequence: 2, text: '워.' };
        return { text: '반가워.', tokens: 4 };
      } finally {
        closed++;
      }
    },
  };
  try {
    const result = await new GovernedProvider(raw, store).generate({
      ...input,
      onStreamProgress: (p) => progress.push(p.chunks),
    });
    assert.equal(result.text, '반가워.');
    assert.equal(result.streamed, true);
    assert.equal(normal, 0);
    assert.equal(streams, 1);
    assert.equal(closed, 1);
    assert.deepEqual(progress, [1, 2, 2]);
  } finally {
    store.close();
  }
});
test('C160 conflicting duplicates, truncation, cancellation and permission withdrawal never retry started output', async () => {
  for (const mode of ['duplicate', 'truncation', 'cancel', 'revoke'] as const) {
    const store = new SqliteRepository(),
      abort = new AbortController();
    let calls = 0,
      allowed = true;
    const raw: TextProvider = {
      name: 'stream',
      supportsStreaming: true,
      async generate() {
        throw Error('normal forbidden');
      },
      async *stream() {
        calls++;
        yield { sequence: 1, text: '부분' };
        if (mode === 'cancel') abort.abort();
        if (mode === 'revoke') allowed = false;
        if (mode === 'duplicate') yield { sequence: 1, text: '충돌' };
        if (mode === 'truncation') throw TypeError('network disconnected');
        yield { sequence: 2, text: ' 답변.' };
        return { text: '부분 답변.', tokens: 2 };
      },
    };
    try {
      await assert.rejects(
        new GovernedProvider(raw, store).generate({
          ...input,
          signal: abort.signal,
          allowed: () => allowed,
        }),
      );
      assert.equal(calls, 1);
      assert.equal(store.list<any>('usage')[0].status, mode === 'cancel' ? 'cancelled' : 'failed');
    } finally {
      store.close();
    }
  }
});
test('C160 actual SSE event IDs deduplicate explicit repeats, without dropping repeated words', async () => {
  const config = compatibleConnectionSchema.parse({
    endpoint: 'https://synthetic.example/v1',
    model: 'synthetic',
    stream: true,
  });
  const chunk = (id: string, text: string, finish: string | null = null) =>
    `id: ${id}\ndata: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finish }] })}\n\n`;
  const provider = new CompatibleProvider(
    config,
    undefined,
    async () =>
      new Response(
        chunk('1', '하') + chunk('1', '하') + chunk('2', '하.') + 'id: end\ndata: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  );
  // A completion marker is required even when all text has arrived.
  await assert.rejects(provider.generate(input), /stream_incomplete/);
  const complete = new CompatibleProvider(
    config,
    undefined,
    async () =>
      new Response(
        chunk('1', '하') + chunk('1', '하') + chunk('2', '하.', 'stop') + 'data: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  );
  assert.equal((await complete.generate(input)).text, '하하.');
});
test('C160 Web reconnect replays only progress metadata, final checked text once and repeated POST calls no model twice', async (t) => {
  const { httpFixture } = await import('./http-helper.js'),
    { Engine } = await import('../packages/core/src/engine.js'),
    { TaskRouter } = await import('../packages/providers/src/task-router.js');
  let worker!: InstanceType<typeof Engine>,
    calls = 0,
    controller!: ReadableStreamDefaultController<Uint8Array>,
    started!: () => void;
  const ready = new Promise<void>((r) => (started = r)),
    encoder = new TextEncoder();
  const config = compatibleConnectionSchema.parse({
      endpoint: 'https://synthetic.example/v1',
      model: 'synthetic-model',
      stream: true,
    }),
    data = (text: string, finish: string | null = null) =>
      'data: ' +
      JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finish }] }) +
      '\n\n';
  const raw = new CompatibleProvider(config, undefined, async () => {
    calls++;
    return new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
          c.enqueue(encoder.encode(data('검사 전 스트림')));
          started();
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    );
  });
  const f = await httpFixture(t, (store) => {
    worker = new Engine(
      store,
      new TaskRouter(store, raw, () => {
        throw Error('No fallback');
      }),
    );
    return { engine: worker };
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const room = (await f.request('/rooms', 'POST', { name: 'stream' })).body;
  const body = { text: '스트림 검사', clientRequestId: 'stream-web-request' },
    sent = await f.request(`/rooms/${room.id}/messages`, 'POST', body);
  await ready;
  for (let i = 0; i < 50 && !worker.findTurn(sent.body.turnId)?.streamReception; i++)
    await new Promise((r) => setTimeout(r, 5));
  let rows = (await f.request(`/rooms/${room.id}/messages`)).body as any;
  const pending = rows.find((x: any) => x.role === 'assistant');
  assert.equal(pending.text, '');
  assert.equal(pending.streamReception.chunks, 1);
  const cookie = 'nhs=' + f.auth.session(f.store.list<any>('users')[0].id).token,
    response = await fetch(f.url + `/api/v1/rooms/${room.id}/events`, {
      headers: { Cookie: cookie, 'Last-Event-ID': '0' },
    }),
    reader = response.body!.getReader();
  const replay = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  assert.ok(replay.includes('streaming'));
  assert.ok(!replay.includes('검사 전 스트림'));
  controller.enqueue(encoder.encode(data(' 완성된 답변.', 'stop') + 'data: [DONE]\n\n'));
  controller.close();
  await worker.drain();
  rows = (await f.request(`/rooms/${room.id}/messages`)).body;
  const completed = rows.find((x: any) => x.role === 'assistant');
  assert.equal(completed.status, 'sent');
  assert.equal(completed.streamReception.state, 'complete');
  assert.ok(completed.text.includes('검사 전 스트림 완성된 답변.'));
  await f.request(`/rooms/${room.id}/messages`, 'POST', body);
  await worker.drain();
  assert.equal(calls, 1);
  assert.equal(worker.turns(room.id).filter((x) => x.role === 'assistant').length, 1);
  await worker.shutdown();
});
