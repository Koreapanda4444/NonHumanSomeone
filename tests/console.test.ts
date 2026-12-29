import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
test('C08a console accepts piped text without an IPC socket', () => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'apps/console/src/main.ts'], {
    input: '안녕\n/quit\n',
    encoding: 'utf8',
    env: { ...process.env, NHS_CONSOLE_DB: ':memory:' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /모의 · 희수/);
});
