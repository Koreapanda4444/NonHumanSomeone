import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import type { InstagramReceipt } from '../packages/adapters/src/instagram/webhook.js';
const raw = (account: string, events: unknown[], changes = false) =>
  Buffer.from(
    JSON.stringify({
      object: 'instagram',
      entry: [{ id: account, ...(changes ? { changes: events } : { messaging: events }) }],
    }),
  );
const msg = (account: string, mid: string, at: number, text = mid) => ({
  sender: { id: 'same-sender' },
  recipient: { id: account },
  timestamp: at,
  message: { mid, text },
});
test('C172 reversed batches process chronologically per receiving account, duplicates/self events/read receipts never generate extra answers', async () => {
  const s = new SqliteRepository();
  let now = 100000,
    calls = 0;
  const order: string[] = [],
    sent: string[] = [],
    e = new Engine(
      s,
      {
        name: 'synthetic',
        generate: async (input) => {
          calls++;
          order.push(input.messages.at(-1)!.content);
          return { text: '확인한 메시지에 대한 답변이야.', tokens: 1 };
        },
      },
      { now: () => now },
    );
  const w = new InstagramWebhook(
      s,
      'synthetic',
      'verify',
      new Set(['a', 'b']),
      () => true,
      () => now,
    ),
    clients = new Map(
      ['a', 'b'].map((account) => [
        account,
        new InstagramClient(account, 'synthetic-token', 'v99.0', async (url, init) => {
          assert.match(String(url), new RegExp('/' + account + '/messages$'));
          sent.push(account + ':' + JSON.parse(String(init?.body)).recipient.id);
          return Response.json({ message_id: 'remote-' + sent.length });
        }),
      ]),
    ),
    a = new InstagramAdapter(e, w, clients);
  try {
    const reversed = [
      msg('a', 'z-first', 90000, '첫째 메시지'),
      msg('a', 'a-second', 91000, '둘째 메시지'),
    ].reverse();
    const body = raw('a', reversed);
    assert.equal(w.accept(body).length, 2);
    assert.equal(w.accept(body).length, 0);
    w.accept(raw('b', [msg('b', 'z-first', 90000, '다른 수신 계정')], false));
    w.accept(
      raw('a', [
        { ...msg('a', 'self', 92000), is_self: true },
        { ...msg('a', 'echo', 92000), message: { mid: 'echo', text: 'outgoing', is_echo: true } },
        {
          sender: { id: 'a' },
          recipient: { id: 'same-sender' },
          timestamp: 92000,
          message: { mid: 'outgoing', text: 'ignore' },
        },
      ]),
    );
    const seen = raw(
      'a',
      [
        {
          field: 'messaging_seen',
          value: {
            sender: { id: 'same-sender' },
            recipient: { id: 'a' },
            timestamp: '95000',
            read: { mid: 'remote' },
          },
        },
      ],
      true,
    );
    assert.equal(w.accept(seen).length, 0);
    w.accept(seen);
    assert.equal(
      s.list<{ id: string; kind?: string }>('audit').filter((x) => x.kind === 'seen').length,
      1,
    );
    await a.drain();
    await a.drain();
    assert.equal(calls, 3);
    assert.equal(sent.length, 3);
    assert.ok(order.indexOf('첫째 메시지') < order.indexOf('둘째 메시지'));
    assert.equal(s.list('rooms').length, 2);
    w.accept(raw('a', [msg('a', 'late', 90500, '나중에 도착한 과거 메시지')]));
    assert.equal(w.pending()[0]!.lateArrival, true);
    await a.drain();
    assert.equal(calls, 4);
    assert.equal(
      s
        .list<InstagramReceipt>('inbox')
        .filter((r) => r.id.startsWith('instagram-webhook:') && r.status === 'done').length,
      4,
    );
    now += 86400000;
    w.accept(
      raw('a', [
        {
          sender: { id: 'same-sender' },
          recipient: { id: 'a' },
          timestamp: now,
          read: { mid: 'later' },
        },
      ]),
    );
    w.accept(raw('a', [msg('a', 'expired', 91001, '지난 메시지')]));
    await a.drain();
    assert.equal(calls, 4);
    assert.equal(
      w.lastInboundAt(
        s.list<InstagramReceipt>('inbox').find((r) => r.event?.eventId === 'expired')!.event,
      ),
      91001,
    );
  } finally {
    await e.shutdown();
    s.close();
  }
});
test('C172 a slow receiving account does not hold another account queue; seen or unsupported fields do not open response windows', async () => {
  const s = new SqliteRepository();
  let release!: () => void,
    entered = false;
  const e = new Engine(
    s,
    {
      name: 'synthetic',
      generate: async (input) => {
        if (input.messages.at(-1)!.content === '느린 계정') {
          entered = true;
          await new Promise<void>((r) => (release = r));
        }
        return { text: '합성 결과야.', tokens: 1 };
      },
    },
    { now: () => 100000 },
  );
  const w = new InstagramWebhook(
    s,
    'synthetic',
    'verify',
    new Set(['a', 'b']),
    () => true,
    () => 100000,
  );
  const sent: string[] = [],
    clients = new Map(
      ['a', 'b'].map((id) => [
        id,
        new InstagramClient(id, 'synthetic', 'v99.0', async () => {
          sent.push(id);
          return Response.json({ message_id: 'r' + id });
        }),
      ]),
    );
  const a = new InstagramAdapter(e, w, clients);
  try {
    w.accept(raw('a', [msg('a', '1', 90000, '느린 계정')]));
    w.accept(raw('b', [msg('b', '2', 90000, '빠른 계정')]));
    const work = a.drain();
    for (let i = 0; i < 200 && !sent.includes('b'); i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(entered, true);
    assert.deepEqual(sent, ['b']);
    release();
    await work;
    assert.deepEqual(sent, ['b', 'a']);
    assert.equal(
      w.accept(raw('a', [{ field: 'message_reactions', value: { arbitrary: 'ignored' } }], true))
        .length,
      0,
    );
    assert.throws(() =>
      w.accept(
        raw('a', [
          {
            sender: { id: 'same-sender' },
            recipient: { id: 'b' },
            timestamp: 95000,
            read: { mid: 'wrong-account' },
          },
        ]),
      ),
    );
  } finally {
    release?.();
    await e.shutdown();
    s.close();
  }
});
