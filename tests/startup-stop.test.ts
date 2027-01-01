import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireDataLock } from '../apps/server/src/data-lock.js';
test('C177 SIGTERM during actual server startup aborts a synthetic pending connector and releases its own data lock before opening HTTP', async () => {
  const data = mkdtempSync(join(tmpdir(), 'nhs-startup-stop-'));
  const source =
    "import { start } from './apps/server/src/main.ts'; const keepAlive=setInterval(()=>{},1000);start({connectDiscord:async(...args)=>{const signal=args[5];process.stdout.write('SYNTHETIC_STARTUP_WAITING\\n');await new Promise(resolve=>{if(signal.aborted)return resolve();signal.addEventListener('abort',resolve,{once:true});});throw signal.reason;}}).catch(error=>{clearInterval(keepAlive);if(error.name==='AbortError')process.stdout.write('SYNTHETIC_SHUTDOWN_COMPLETED\\n');if(error.name!=='AbortError'){process.stderr.write('Synthetic startup did not cancel cleanly');process.exitCode=1;}});";
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', source], {
    env: {
      ...process.env,
      DATA_DIR: data,
      TEXT_PROVIDER: 'mock',
      HOST: '127.0.0.1',
      PORT: '5444',
      DISCORD_ENABLED: 'true',
      DISCORD_BOT_TOKEN: 'synthetic-token',
      DISCORD_ALLOWED_DM_USERS: 'synthetic-user',
      INSTAGRAM_ENABLED: 'false',
      META_ACCESS_TOKEN: '',
      META_APP_SECRET: '',
      META_VERIFY_TOKEN: '',
      INSTAGRAM_ACCOUNT_ID: '',
      IMAGE_PROVIDER: 'disabled',
      VOICE_ENABLED: 'false',
      STT_API_KEY: '',
      TTS_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '',
    errors = '';
  child.stdout!.on('data', (b) => (output += b));
  child.stderr!.on('data', (b) => (errors += b));
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  );
  try {
    const deadline = Date.now() + 15000;
    while (!output.includes('SYNTHETIC_STARTUP_WAITING')) {
      if (Date.now() > deadline || child.exitCode !== null)
        throw Error('Synthetic connector did not start: ' + errors);
      await new Promise((r) => setTimeout(r, 10));
    }
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    const stopped = await exit;
    clearTimeout(timer);
    assert.deepEqual(stopped, { code: 0, signal: null }, errors);
    assert.match(output, /SYNTHETIC_SHUTDOWN_COMPLETED/);
    const release = await acquireDataLock(data);
    await release();
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await exit;
    }
    rmSync(data, { recursive: true, force: true });
  }
});
