import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
test('C49 default Instagram diagnostic proves a mock round trip and labels live checks unverified', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/instagram-check.ts'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.mode, 'mock');
  assert.equal(data.sent, 1);
  assert.equal(data.liveRoundTrip, 'unverified');
  const guarded = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/instagram-check.ts', '--live'],
    { encoding: 'utf8', env: { ...process.env, INSTAGRAM_LIVE_TEST: 'false' } },
  );
  assert.notEqual(guarded.status, 0);
  assert.match(guarded.stderr, /Explicit/);
});
