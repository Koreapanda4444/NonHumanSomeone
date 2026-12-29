import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from '../apps/server/src/main.js';
import { Cutover, type SenderProcess } from '../apps/server/src/cutover.js';
import { acquireDataLock } from '../apps/server/src/data-lock.js';
test('C58 one data writer, real HTTP readiness, graceful close and same-data restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'nhs-runtime-'));
  const before = { ...process.env };
  Object.assign(process.env, {
    DATA_DIR: directory,
    PORT: String(44000 + Math.floor(Math.random() * 10000)),
    HOST: '127.0.0.1',
    TEXT_PROVIDER: 'mock',
    DISCORD_ENABLED: 'false',
    INSTAGRAM_ENABLED: 'false',
    MAX_TOKENS: '321',
    DAILY_CALLS: '17',
  });
  let first: Awaited<ReturnType<typeof start>> | undefined;
  try {
    first = await start();
    const address = first.server.address();
    assert.ok(address && typeof address === 'object');
    assert.equal((await fetch(`http://127.0.0.1:${address.port}/ready`)).status, 200);
    assert.equal(
      first.store.get<{ id: string; maxTokens: number }>('settings', 'generation')?.maxTokens,
      321,
    );
    await assert.rejects(acquireDataLock(directory), /already locked/);
    const stopping = first.lifecycle.stop();
    assert.equal(first.lifecycle.stop(), stopping);
    await stopping;
    first = undefined;
    const second = await start();
    await second.lifecycle.stop();
    const release = await acquireDataLock(directory);
    await release();
  } finally {
    await first?.lifecycle.stop();
    process.env = before;
    await rm(directory, { recursive: true, force: true });
  }
});
test('C58 cutover and rollback never overlap; an unconfirmed stop prevents the new sender', async () => {
  let oldOn = true,
    nextOn = false,
    overlaps = 0,
    failStop = false;
  const observe = () => {
    if (oldOn && nextOn) overlaps++;
  };
  const old: SenderProcess = {
    running: async () => oldOn,
    start: async () => {
      oldOn = true;
      observe();
    },
    stop: async () => {
      if (!failStop) oldOn = false;
    },
  };
  const next: SenderProcess = {
    running: async () => nextOn,
    start: async () => {
      nextOn = true;
      observe();
    },
    stop: async () => {
      nextOn = false;
    },
  };
  const transition = new Cutover(old, next);
  await transition.forward();
  assert.ok(!oldOn && nextOn);
  await transition.rollback();
  assert.ok(oldOn && !nextOn);
  assert.equal(overlaps, 0);
  failStop = true;
  await assert.rejects(transition.forward(), /still running/);
  assert.equal(nextOn, false);
  failStop = false;
  next.start = async () => {
    nextOn = true;
    throw Error('startup failure');
  };
  await assert.rejects(transition.forward(), /startup failure/);
  assert.equal(nextOn, false);
  await old.start();
  assert.equal(overlaps, 0);
});
