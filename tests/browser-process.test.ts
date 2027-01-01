import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { stopChild } from './browser/process.js';
test('C167a completed synthetic processes release escalation timers and signal exits can be stopped twice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = Object.assign(new EventEmitter(), {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: (signal: string) => {
        signals.push(signal);
        return true;
      },
    }),
    signals: string[] = [];
  const stop = stopChild(child as unknown as ChildProcess, 50);
  child.signalCode = 'SIGTERM';
  child.emit('exit', null, 'SIGTERM');
  await stop;
  t.mock.timers.tick(100);
  await stopChild(child as unknown as ChildProcess, 50);
  assert.deepEqual(signals, ['SIGTERM']);
  assert.equal(child.listenerCount('exit'), 0);
  assert.equal(child.listenerCount('error'), 0);
});
test('C167a native child stop completes and leaves a subsequently launched process alive', async () => {
  const launch = () =>
    spawn(process.execPath, ['-e', "process.stdout.write('ready');setInterval(()=>{},1000)"], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const first = launch();
  await once(first.stdout!, 'data');
  await stopChild(first, 30);
  await stopChild(first, 30);
  const next = launch();
  try {
    await once(next.stdout!, 'data');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(next.exitCode, null);
    assert.equal(next.signalCode, null);
  } finally {
    await stopChild(next, 30);
  }
});
