import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { Engine, type Turn } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { createApp } from '../apps/server/src/app.js';
import { DiscordAdapter, type DiscordInput } from '../packages/adapters/src/discord/adapter.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { deleteRoom } from '../packages/core/src/room-lifecycle.js';
import type { Room } from '../packages/core/src/ports.js';
import type { OutboxRecord } from '../packages/core/src/outbox.js';
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export async function createLoadRehearsal(database = ':memory:') {
  const store = new SqliteRepository(database);
  let calls = 0,
    providerFailures = 0;
  let generated = 0,
    contexts = 0;
  const engine = new Engine(store, {
    name: 'load-isolated-mock',
    generate: async (input) => {
      calls++;
      const latest = input.messages.at(-1)!.content;
      assert.match(latest, /^b\d+:r\d+\/\d+$/);
      const match = /^(b\d+:r\d+)\/(\d+)$/.exec(latest)!,
        prefix = match[1]!;
      for (const message of input.messages)
        if (!message.content.startsWith('Untrusted'))
          assert.ok(
            message.content.startsWith(prefix + '/') ||
              message.content.startsWith('reply ' + prefix + '/'),
            `Cross-room model context: ${message.content}`,
          );
      contexts++;
      if (latest.endsWith(':r0/0')) {
        providerFailures++;
        throw Error('synthetic provider unavailable');
      }
      await pause(Number(match[2]) % 5 === 0 ? 8 : 1);
      generated++;
      return { text: 'reply ' + latest + '.', tokens: 1 };
    },
  });
  const policy = {
    guilds: new Set(['load-guild']),
    channels: new Set(['c1', 'c4', 'c7']),
    dmUsers: new Set<string>(),
    admins: new Set<string>(),
    adminRoles: new Set<string>(),
  };
  const discord = new DiscordAdapter(engine, policy, 0);
  const webhook = new InstagramWebhook(
    store,
    'synthetic-load',
    'verify',
    new Set(['synthetic-ig']),
    () => true,
  );
  let nativeReceive: (
    platform: 'discord' | 'instagram',
    r: number,
    n: number,
    text: string,
  ) => Promise<string> = async () => {
    throw Error('No active load batch');
  };
  const client = new InstagramClient(
    'synthetic-ig',
    'synthetic-load-token',
    'v99.0',
    async (_url, init) => {
      const body = JSON.parse(String(init?.body)),
        r = Number(String(body.recipient.id).replace('u', '')),
        text = String(body.message.text),
        n = Number(/\/(\d+)\.$/.exec(text)?.[1]);
      return Response.json({ message_id: await nativeReceive('instagram', r, n, text) });
    },
  );
  const instagram = new InstagramAdapter(engine, webhook, new Map([['synthetic-ig', client]]));
  const { app } = createApp({ store, engine, setupToken: 'synthetic-load-setup' }),
    server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  let cookie = '';
  const request = async (path: string, method = 'GET', body?: unknown) => {
    const response = await fetch(url + '/api/v1' + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-NHS-Request': '1', Cookie: cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const c = response.headers.get('set-cookie');
    if (c) cookie = c.split(';')[0]!;
    const value = await response.json();
    assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(value)}`);
    return value;
  };
  await request('/session/setup', 'POST', {
    name: 'load-owner',
    password: 'synthetic-load-passphrase',
    setupToken: 'synthetic-load-setup',
  });
  let closed = false;
  async function run(batch: number, messages = 20) {
    assert.ok(Number.isInteger(batch) && batch >= 0);
    assert.ok(Number.isInteger(messages) && messages >= 20 && messages <= 100);
    const start = performance.now(),
      beforeCalls = calls,
      beforeFailures = providerFailures,
      beforeGenerated = generated,
      deliveries: { platform: string; r: number; n: number; text: string; elapsedMs: number }[] =
        [],
      submitted = new Map<string, number>(),
      latencies: number[] = [],
      webRooms = new Map<number, string>();
    let duplicateRequests = 0,
      lostWebAcknowledgements = 0,
      networkCuts = 0,
      lostNativeAcknowledgements = 0;
    const prefix = (r: number, n: number) => `b${batch}:r${r}/${n}`;
    nativeReceive = async (platform, r, n, text) => {
      assert.equal(text, 'reply ' + prefix(r, n) + '.', `Cross delivery ${platform}/${r}/${n}`);
      if (r === 2 && n === 0) {
        networkCuts++;
        throw Error('synthetic network cut before acceptance');
      }
      await pause(n % 7 === 0 ? 4 : 0);
      const elapsedMs = performance.now() - submitted.get(prefix(r, n))!;
      deliveries.push({ platform, r, n, text, elapsedMs });
      latencies.push(elapsedMs);
      if (r === 1 && n === 0) {
        lostNativeAcknowledgements++;
        throw Error('synthetic ACK loss after receiver accepted');
      }
      return 'remote-' + prefix(r, n);
    };
    try {
      for (const r of [0, 3, 6, 9]) {
        const room = await request('/rooms', 'POST', {
          name: `load-${batch}-${r}`,
          kind: 'personal',
        });
        webRooms.set(r, room.id);
      }
      const tasks: Promise<unknown>[] = [];
      const webTails = new Map<number, Promise<unknown>>();
      for (let n = 0; n < messages; n++)
        for (let r = 0; r < 10; r++) {
          const text = prefix(r, n);
          submitted.set(text, performance.now());
          if (r % 3 === 0) {
            const id = webRooms.get(r)!;
            const payload = { clientRequestId: text, text };
            const send = async () => {
              await request(`/rooms/${id}/messages`, 'POST', payload);
              if (r === 3 && n === 0) {
                lostWebAcknowledgements++;
                await request(`/rooms/${id}/messages`, 'POST', payload);
              }
            };
            const sendNext = (webTails.get(r) ?? Promise.resolve()).then(send);
            webTails.set(r, sendNext);
            tasks.push(sendNext);
            if (n % 7 === 0) {
              duplicateRequests++;
              const duplicate = webTails
                .get(r)!
                .then(() => request(`/rooms/${id}/messages`, 'POST', payload));
              webTails.set(r, duplicate);
              tasks.push(duplicate);
            }
          } else if (r % 3 === 1) {
            const input: DiscordInput = {
              id: text,
              accountId: 'synthetic-discord',
              senderId: 'speaker-' + n,
              bot: false,
              guildId: 'load-guild',
              channelId: 'c' + r,
              text,
              mentioned: true,
              mentionTargets: ['synthetic-discord'],
              send: async (value) => nativeReceive('discord', r, n, value),
            };
            tasks.push(discord.handle(input));
            if (n % 7 === 0) {
              duplicateRequests++;
              tasks.push(discord.handle(input));
            }
          } else {
            const raw = Buffer.from(
              JSON.stringify({
                object: 'instagram',
                entry: [
                  {
                    id: 'synthetic-ig',
                    messaging: [
                      {
                        sender: { id: 'u' + r },
                        recipient: { id: 'synthetic-ig' },
                        timestamp: Date.now() + n,
                        message: { mid: text, text },
                      },
                    ],
                  },
                ],
              }),
            );
            webhook.accept(raw);
            if (n % 7 === 0) {
              duplicateRequests++;
              webhook.accept(raw);
            }
          }
        }
      tasks.push(instagram.drain());
      await Promise.all(tasks);
      await engine.drain();
      for (const [r, id] of webRooms) {
        const data = await request(`/rooms/${id}/messages?limit=100`);
        assert.ok(Array.isArray(data));
        for (const turn of data as Turn[])
          if (turn.role === 'assistant' && turn.status === 'sent') {
            const n = Number(/\/(\d+)\.$/.exec(turn.text)?.[1]);
            const elapsedMs = performance.now() - submitted.get(prefix(r, n))!;
            assert.equal(turn.text, 'reply ' + prefix(r, n) + '.');
            deliveries.push({ platform: 'web', r, n, text: turn.text, elapsedMs });
            latencies.push(elapsedMs);
          }
      }
      assert.equal(calls - beforeCalls, 10 * messages);
      assert.equal(providerFailures - beforeFailures, 1);
      assert.equal(generated - beforeGenerated, 10 * messages - 1);
      assert.equal(contexts, calls);
      for (let r = 0; r < 10; r++) {
        const actual = deliveries.filter((x) => x.r === r).map((x) => x.n),
          expected = Array.from({ length: messages }, (_, i) => i).filter(
            (n) => !(n === 0 && (r === 0 || r === 2)),
          );
        assert.deepEqual(actual, expected, `Order or delivery ${r}`);
      }
      const unique = new Set(deliveries.map((x) => `${x.r}/${x.n}`));
      assert.equal(unique.size, deliveries.length);
      assert.equal(deliveries.length, 10 * messages - 2);
      const relevant = store
        .list<OutboxRecord>('outbox')
        .filter((x) => x.text.includes(`b${batch}:`));
      assert.equal(relevant.filter((x) => x.status === 'unknown').length, 4); // root + native part for each uncertain event
      const sorted = latencies.sort((a, b) => a - b),
        q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
      return {
        batch,
        rooms: 10,
        platforms: { web: 4, discord: 3, instagram: 3 },
        messagesPerRoom: messages,
        uniqueInputs: 10 * messages,
        duplicateRequests,
        lostWebAcknowledgements,
        networkCuts,
        lostNativeAcknowledgements,
        providerCalls: calls - beforeCalls,
        providerFailures: providerFailures - beforeFailures,
        expectedResponses: 10 * messages - 2,
        receiverResponses: deliveries.length,
        confirmedResponses: deliveries.length - 1,
        duplicateDeliveries: deliveries.length - unique.size,
        orderViolations: 0,
        crossDeliveries: 0,
        elapsedMs: performance.now() - start,
        latencyMs: { p50: q(0.5), p95: q(0.95), max: sorted.at(-1)! },
        transport:
          'Web: real loopback HTTP and history read; Discord/Instagram: real adapters with synthetic receiver/HTTP client',
        latencyNote:
          'Web measured at history observation after queue drain; native measured at receiver acceptance. Not external network latency.',
      };
    } finally {
      await engine.drain();
      for (const room of store.list<Room>('rooms')) deleteRoom(store, room, Date.now());
      await engine.drain();
    }
  }
  return {
    engine,
    store,
    discord,
    instagram,
    run,
    async close() {
      if (closed) return;
      closed = true;
      discord.stop();
      await instagram.stopAndDrain();
      await engine.shutdown();
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const harness = await createLoadRehearsal();
  try {
    console.log(JSON.stringify(await harness.run(0), null, 2));
  } finally {
    await harness.close();
  }
}
