import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createLoadRehearsal } from './load-rehearsal.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { deleteRoom } from '../packages/core/src/room-lifecycle.js';
import { MediaService, LocalObjects } from '../packages/storage/src/media.js';
import type { Room } from '../packages/core/src/ports.js';
export function soakOptions(args: string[]) {
  const value = (key: string, fallback: number) => {
    const raw = args.find((a) => a.startsWith('--' + key + '='));
    const n = raw ? Number(raw.split('=')[1]) : fallback;
    if (!Number.isFinite(n) || n < 1) throw Error('Invalid ' + key);
    return n;
  };
  for (const arg of args)
    if (!/^--(?:seconds|interval)=/.test(arg)) throw Error('Unknown soak option');
  return { seconds: value('seconds', 1805), interval: value('interval', 60) };
}
export async function runSoak(options: { seconds: number; interval: number }) {
  assert.ok(options.seconds >= 1 && options.interval >= 1);
  const directory = mkdtempSync(join(tmpdir(), 'nhs-soak-')),
    mediaDirectory = join(directory, 'media'),
    harness = await createLoadRehearsal(join(directory, 'nhs.sqlite')),
    media = new MediaService(harness.store, new LocalObjects(mediaDirectory));
  mkdirSync(mediaDirectory, { recursive: true, mode: 0o700 });
  const started = new Date().toISOString(),
    start = performance.now();
  let cycles = 0,
    inputs = 0,
    receiverResponses = 0;
  const warnings: string[] = [];
  const warning = (w: Error) => warnings.push(w.name);
  process.on('warning', warning);
  const snapshot = () => {
    globalThis.gc?.();
    const memory = process.memoryUsage();
    return {
      elapsedMs: performance.now() - start,
      heapUsed: memory.heapUsed,
      rss: memory.rss,
      external: memory.external,
      resources: process.getActiveResourcesInfo().reduce<Record<string, number>>((a, key) => {
        a[key] = (a[key] ?? 0) + 1;
        return a;
      }, {}),
      engine: harness.engine.runtimeStats(),
      discord: { ...harness.discord.stats(), burst: harness.discord.bursts.stats() },
      instagram: harness.instagram.stats(),
      mediaFiles: readdirSync(mediaDirectory).length,
      durable: {
        tombstones: harness.store.list('tombstones').length,
        audit: harness.store.list('audit').length,
        settings: harness.store.list('settings').length,
      },
    };
  };
  const assertIdle = (state: ReturnType<typeof snapshot>) => {
    for (const value of Object.values(state.engine)) assert.equal(value, 0, 'Engine work retained');
    assert.equal(
      state.discord.pending +
        state.discord.typing +
        state.discord.subscriptions +
        state.discord.burst.groups +
        state.discord.burst.pendingIds +
        state.discord.burst.timers,
      0,
    );
    assert.ok(state.discord.burst.recentIds <= 4096);
    assert.equal(state.instagram.pending, 0);
    assert.equal(state.instagram.draining, false);
    assert.equal(state.mediaFiles, 0);
  };
  let baseline: ReturnType<typeof snapshot> | undefined;
  try {
    // Warm HTTP pool, code paths and SQLite caches before measuring JavaScript heap growth.
    await harness.run(900000);
    baseline = snapshot();
    assertIdle(baseline);
    console.log(
      JSON.stringify({
        kind: 'soak-start',
        started,
        targetSeconds: options.seconds,
        intervalSeconds: options.interval,
        forcedGC: Boolean(globalThis.gc),
        baseline,
      }),
    );
    while (cycles === 0 || performance.now() - start < options.seconds * 1000) {
      const cycleStart = performance.now(),
        result = await harness.run(cycles);
      inputs += result.uniqueInputs;
      receiverResponses += result.receiverResponses;
      const event = incomingSchema.parse({
        platform: 'web',
        accountId: 'local',
        roomId: 'temporary-probe',
        senderId: 'probe',
        eventId: 'temp-' + cycles,
        occurredAt: Date.now(),
        text: `b${cycles}:r99/21`,
      });
      const room = harness.engine.roomFor(event);
      harness.store.put('rooms', { ...room, kind: 'temporary' });
      await harness.engine.receive(event);
      harness.engine.clearTemporary('probe');
      await harness.engine.drain();
      assert.equal(harness.engine.turns(room.id).length, 0);
      deleteRoom(harness.store, room, Date.now());
      const fileRoom = harness.engine.roomFor({
        ...event,
        roomId: 'file-probe',
        eventId: 'file-' + cycles,
      });
      const file = await media.create(
        'probe',
        fileRoom.id,
        Buffer.from('synthetic disposable file'),
        'text/plain',
        'probe.txt',
        10000,
      );
      await media.delete('probe', file.id);
      await media.cleanupOrphans();
      deleteRoom(harness.store, fileRoom, Date.now());
      await harness.engine.drain();
      await new Promise<void>((r) => setImmediate(r));
      cycles++;
      const state = snapshot();
      assertIdle(state);
      assert.equal(warnings.length, 0, JSON.stringify(warnings));
      console.log(
        JSON.stringify({
          kind: 'soak-cycle',
          cycles,
          inputs,
          receiverResponses,
          load: result,
          state,
        }),
      );
      const wait = Math.min(
        options.interval * 1000 - (performance.now() - cycleStart),
        options.seconds * 1000 - (performance.now() - start),
      );
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    const final = snapshot();
    assertIdle(final);
    const elapsedMs = performance.now() - start,
      heapGrowth = final.heapUsed - baseline.heapUsed;
    if (globalThis.gc)
      assert.ok(heapGrowth < 32 * 1024 * 1024, `JS heap grew ${heapGrowth} bytes after warmup`);
    assert.equal(warnings.length, 0);
    const result = {
      kind: 'soak-result',
      started,
      finished: new Date().toISOString(),
      elapsedMs,
      cycles,
      inputs,
      receiverResponses,
      forcedGC: Boolean(globalThis.gc),
      heapGrowth,
      baseline,
      final,
      longRun: elapsedMs >= 1800000,
      status: elapsedMs >= 1800000 ? 'long_run_passed' : 'short_run_passed_not_long_run',
      warningCount: warnings.length,
      scope:
        'Actual elapsed loopback HTTP and synthetic native clients, file-backed current SQLite, repeated fault batches, discarded temporary engines and media cleanup. Persistent audit/tombstone retention is measured separately; no live accounts.',
    };
    console.log(JSON.stringify(result));
    return result;
  } finally {
    process.off('warning', warning);
    await harness.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await runSoak(soakOptions(process.argv.slice(2)));
