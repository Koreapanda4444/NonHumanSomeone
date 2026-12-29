import { InstagramWebhook } from '../../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../../packages/adapters/src/instagram/client.js';
import { InstagramAdapter } from '../../packages/adapters/src/instagram/adapter.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Engine, type Turn } from '../../packages/core/src/engine.js';
import {
  incomingSchema,
  eventKey,
  type Platform,
  type ModelInput,
} from '../../packages/core/src/types.js';
import { SqliteRepository } from '../../packages/storage/src/index.js';
import { MemoryService } from '../../packages/core/src/memory.js';
import { actorFor } from '../../packages/core/src/scopes.js';
import { deleteRoom } from '../../packages/core/src/room-lifecycle.js';
import type { Room } from '../../packages/core/src/ports.js';
import type { OutboxRecord } from '../../packages/core/src/outbox.js';
const input = (platform: Platform, room: number, n: number, text = `r${room}/${n}`) =>
  incomingSchema.parse({
    platform,
    accountId: 'test-' + platform,
    roomId: 'r' + room,
    senderId: 'u' + room,
    eventId: `r${room}/${n}`,
    occurredAt: 1000,
    text,
  });
const defer = () => {
  let release!: () => void;
  const promise = new Promise<void>((r) => {
    release = r;
  });
  return { promise, release };
};
test('C59 ten rooms across all platforms retain 20-event order under duplicates and independent failures', async () => {
  const store = new SqliteRepository();
  let calls = 0;
  const checked: string[] = [];
  const engine = new Engine(
    store,
    {
      name: 'fault-model',
      generate: async (request: ModelInput) => {
        calls++;
        const latest = request.messages.at(-1)!.content;
        const room = latest.split('/')[0]!;
        for (const message of request.messages)
          if (!message.content.startsWith('Untrusted'))
            assert.ok(
              message.content.startsWith(room + '/') ||
                message.content.startsWith('reply ' + room + '/'),
              JSON.stringify(request.messages),
            );
        checked.push(latest);
        if (latest === 'r2/0') throw Error('authentication');
        await Promise.resolve();
        return { text: 'reply ' + latest + '.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const sends = new Map<number, string[]>();
  const jobs: Promise<unknown>[] = [];
  for (let n = 0; n < 20; n++)
    for (let r = 0; r < 10; r++) {
      const platform = (['web', 'discord', 'instagram'] as const)[r % 3]!;
      const event = input(platform, r, n);
      const send = async (text: string) => {
        if (r === 1 && n === 0) throw Error('transport unavailable');
        const rows = sends.get(r) ?? [];
        rows.push(text);
        sends.set(r, rows);
        return 'remote-' + r + '-' + n;
      };
      jobs.push(engine.receive(event, send));
      if (n % 7 === 0) jobs.push(engine.receive(event, send));
    }
  await Promise.all(jobs);
  assert.equal(calls, 200);
  assert.equal(checked.length, 200);
  assert.equal(store.list('inbox').length, 200);
  for (let r = 0; r < 10; r++) {
    const rows = store
      .list<Turn>('turns')
      .filter((t) => t.role === 'user' && t.senderId === 'u' + r)
      .sort((a, b) => a.sequence - b.sequence);
    assert.equal(rows.length, 20);
    assert.deepEqual(
      rows.map((t) => t.text),
      Array.from({ length: 20 }, (_, n) => `r${r}/${n}`),
    );
    assert.deepEqual(
      rows.map((t) => t.sequence),
      Array.from({ length: 20 }, (_, n) => (n + 1) * 2),
    );
    const start = r === 1 || r === 2 ? 1 : 0;
    assert.deepEqual(
      sends.get(r),
      Array.from({ length: 20 - start }, (_, n) => `reply r${r}/${n + start}.`),
    );
  }
  assert.equal(store.list<OutboxRecord>('outbox').filter((x) => x.status === 'unknown').length, 1);
  await engine.shutdown();
  store.close();
});
test('C59 queued requests are immediately visible and cancellable while another room completes', async () => {
  const store = new SqliteRepository(),
    gate = defer(),
    entered = defer();
  let calls = 0,
    sends = 0;
  const engine = new Engine(
    store,
    {
      name: 'blocked',
      generate: async (request) => {
        calls++;
        if (request.messages.at(-1)!.content === 'hold') {
          entered.release();
          await gate.promise;
        }
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const first = input('web', 0, 0, 'hold'),
    second = input('web', 0, 1, 'cancel this');
  const running = engine.receive(first, async () => {
    sends++;
  });
  await entered.promise;
  const queued = engine.receive(second, async () => {
    sends++;
  });
  const pending = engine.findTurn(eventKey(second) + ':assistant');
  assert.equal(pending?.status, 'queued');
  engine.cancel(pending!.id, 'u0');
  assert.equal(engine.findTurn(pending!.id)?.status, 'cancelled');
  assert.equal((await engine.receive(input('instagram', 9, 0)))?.status, 'sent');
  gate.release();
  await Promise.all([running, queued]);
  assert.equal(calls, 2);
  assert.equal(sends, 1);
  await engine.shutdown();
  store.close();
});
test('C59 deleted rooms do not return through queued work or a late provider completion', async () => {
  const store = new SqliteRepository(),
    gate = defer(),
    entered = defer();
  let sends = 0,
    calls = 0;
  const engine = new Engine(
    store,
    {
      name: 'held',
      generate: async () => {
        calls++;
        entered.release();
        await gate.promise;
        return { text: 'private canary.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const first = engine.receive(input('web', 0, 0), async () => {
    sends++;
  });
  await entered.promise;
  const second = engine.receive(input('web', 0, 1), async () => {
    sends++;
  });
  deleteRoom(store, store.get<Room>('rooms', 'r0')!, 1001);
  gate.release();
  await Promise.all([first, second]);
  for (const table of ['rooms', 'turns', 'inbox', 'outbox'] as const)
    assert.equal(store.list(table).length, 0, table);
  assert.equal(calls, 1);
  assert.equal(sends, 0);
  await engine.shutdown();
  store.close();
});
test('C59 late external acknowledgement preserves a concurrent deletion', async () => {
  const store = new SqliteRepository(),
    gate = defer(),
    entered = defer();
  const engine = new Engine(
    store,
    { name: 'mock', generate: async () => ({ text: 'private transport canary.', tokens: 1 }) },
    { now: () => 1000 },
  );
  const sending = engine.receive(input('discord', 0, 0), async () => {
    entered.release();
    await gate.promise;
    return 'remote';
  });
  await entered.promise;
  const room = store.list<Room>('rooms')[0]!;
  deleteRoom(store, room, 1001);
  gate.release();
  await sending;
  assert.equal(store.list('turns').length, 0);
  assert.equal(store.list('outbox').length, 0);
  assert.equal(store.list('inbox').length, 0);
  await engine.shutdown();
  store.close();
});
test('C59 private canaries stay out of other users platforms groups threads and model contexts', async () => {
  const store = new SqliteRepository();
  const observed: ModelInput[] = [];
  const engine = new Engine(
    store,
    {
      name: 'inspect',
      generate: async (request) => {
        observed.push(request);
        return { text: '일반 응답.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const seed = input('web', 0, 0, '게임 이름은 SYNTH_PRIVATE_01이야');
  await engine.receive(seed);
  const room = store.get<Room>('rooms', 'r0')!,
    service = new MemoryService(store);
  const ctx = { actorId: 'u0', room, now: 1000, cap: 0 as const };
  service.propose(ctx, seed.text, [eventKey(seed) + ':user'], true, ['게임']);
  const targets = [
    input('web', 1, 0, '게임 이름'),
    input('discord', 0, 0, '게임 이름'),
    input('instagram', 0, 0, '게임 이름'),
    {
      ...input('discord', 2, 0, '게임 이름'),
      direct: false,
      mentioned: true,
      guildId: 'g',
      threadId: 'thread-a',
    },
    {
      ...input('discord', 2, 1, '게임 이름'),
      direct: false,
      mentioned: true,
      guildId: 'g',
      threadId: 'thread-b',
    },
  ];
  observed.length = 0;
  for (const target of targets) {
    const turn = await engine.receive(target);
    assert.ok(!turn?.text.includes('SYNTH_PRIVATE_01'));
    const dest = engine.roomFor(target);
    assert.deepEqual(
      service.search(
        { actorId: actorFor(store, target), room: dest, now: 1000, cap: 0 },
        '게임 이름',
      ),
      [],
    );
  }
  assert.ok(!JSON.stringify(observed).includes('SYNTH_PRIVATE_01'));
  await engine.shutdown();
  store.close();
});
test('C59 a real killed process quarantines uncertain sends and does not regenerate duplicate inputs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nhs-crash-')),
    database = join(directory, 'nhs.sqlite');
  const module = (file: string) => JSON.stringify(pathToFileURL(resolve(file)).href);
  const event = input('instagram', 7, 0);
  const code = `import {SqliteRepository} from ${module('packages/storage/src/index.ts')};import {Engine} from ${module('packages/core/src/engine.ts')};const s=new SqliteRepository(${JSON.stringify(database)});const e=new Engine(s,{name:'mock',generate:async()=>({text:'reply.',tokens:1})},{now:()=>1000});await e.receive(${JSON.stringify(event)},async()=>{console.log('sending');await new Promise(()=>{});});`;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Crash fixture did not reach send')), 10000);
      child.stdout.on('data', (data) => {
        if (String(data).includes('sending')) {
          clearTimeout(timeout);
          resolve();
        }
      });
      child.once('error', reject);
      child.once('exit', (status) => {
        if (status !== null) {
          clearTimeout(timeout);
          reject(Error('Fixture exited early'));
        }
      });
    });
    child.kill('SIGKILL');
    await new Promise((r) => child.once('exit', r));
    const store = new SqliteRepository(database);
    let calls = 0,
      sends = 0;
    const engine = new Engine(
      store,
      {
        name: 'mock',
        generate: async () => {
          calls++;
          return { text: 'fresh reply.', tokens: 1 };
        },
      },
      { now: () => 1001 },
    );
    assert.equal(engine.findTurn(eventKey(event) + ':assistant')?.status, 'unknown');
    await engine.receive(event, async () => {
      sends++;
    });
    assert.equal(calls, 0);
    assert.equal(sends, 0);
    assert.equal(store.list<OutboxRecord>('outbox')[0]?.status, 'unknown');
    assert.equal(
      (
        await engine.receive(input('web', 8, 0), async () => {
          sends++;
        })
      )?.status,
      'sent',
    );
    assert.equal(sends, 1);
    await engine.shutdown();
    store.close();
  } finally {
    child.kill('SIGKILL');
    await rm(directory, { recursive: true, force: true });
  }
});

test('C59 deleting a fact during its source generation cannot restore the redacted inbox payload', async () => {
  const store = new SqliteRepository(),
    gate = defer(),
    entered = defer();
  let sends = 0;
  const engine = new Engine(
    store,
    {
      name: 'held',
      generate: async () => {
        entered.release();
        await gate.promise;
        return { text: 'SYNTH_REDACTION_02.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  const event = input('web', 0, 0, '게임 이름은 SYNTH_REDACTION_02야');
  const running = engine.receive(event, async () => {
    sends++;
  });
  await entered.promise;
  const room = store.get<Room>('rooms', 'r0')!,
    service = new MemoryService(store),
    context = { actorId: 'u0', room, now: 1000, cap: 0 as const };
  const fact = service.propose(context, event.text, [eventKey(event) + ':user'], true, ['게임']);
  service.delete(context, fact.id);
  gate.release();
  await running;
  for (const table of ['turns', 'inbox', 'outbox', 'memories'] as const)
    assert.ok(!JSON.stringify(store.list(table)).includes('SYNTH_REDACTION_02'), table);
  assert.equal(sends, 0);
  await engine.shutdown();
  store.close();
});
test('C59 an acknowledged but unprocessed Instagram receipt survives engine startup and a late ACK cannot recreate deleted receipts', async () => {
  const store = new SqliteRepository(),
    gate = defer(),
    entered = defer();
  let calls = 0,
    sends = 0;
  const webhook = new InstagramWebhook(
    store,
    'synthetic',
    'verify',
    new Set(['account']),
    () => true,
    () => 1000,
  );
  const payload = Buffer.from(
    JSON.stringify({
      object: 'instagram',
      entry: [
        {
          id: 'account',
          messaging: [
            {
              sender: { id: 'sender' },
              recipient: { id: 'account' },
              timestamp: 900,
              message: { mid: 'received', text: 'private received canary' },
            },
          ],
        },
      ],
    }),
  );
  webhook.accept(payload);
  const engine = new Engine(
    store,
    {
      name: 'mock',
      generate: async () => {
        calls++;
        return { text: 'reply.', tokens: 1 };
      },
    },
    { now: () => 1000 },
  );
  assert.equal(webhook.pending().length, 1);
  const client = new InstagramClient('account', 'synthetic', 'v99.0', async () => {
    sends++;
    entered.release();
    await gate.promise;
    return Response.json({ message_id: 'remote' });
  });
  const adapter = new InstagramAdapter(engine, webhook, new Map([['account', client]]));
  const draining = adapter.drain();
  await entered.promise;
  deleteRoom(store, store.list<Room>('rooms')[0]!, 1001);
  gate.release();
  await draining;
  assert.equal(calls, 1);
  assert.equal(sends, 1);
  assert.equal(store.list('inbox').length, 0);
  assert.equal(store.list('outbox').length, 0);
  assert.equal(store.list('turns').length, 0);
  await engine.shutdown();
  store.close();
});
