import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
test('C178 every registered v0.1.0 contract remains present and no test is skipped, todo or exclusively selected', () => {
  const result = spawnSync(process.execPath, ['scripts/regression-baseline.mjs'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const audit = JSON.parse(result.stdout);
  assert.equal(audit.baselineRuntimeTests, 153);
  assert.equal(audit.retained, audit.baselineRegistrations);
  assert.deepEqual(audit.missing, []);
  assert.deepEqual(audit.disabled, []);
  assert.ok(audit.additionalRegistrations > 0);
});
test('C178 registry guard rejects a deleted contract and disabled/exclusive cases rather than hiding them', () => {
  const root = mkdtempSync(join(tmpdir(), 'nhs-regression-registry-'));
  mkdirSync(join(root, 'tests'));
  const baseline = join(root, 'baseline.json'),
    file = join(root, 'tests', 'contract.test.ts');
  writeFileSync(
    baseline,
    JSON.stringify({
      version: 'fixture',
      commit: 'fixture',
      runtimeTests: 1,
      registrations: [{ file: 'tests/contract.test.ts', register: 'test', name: '"retained"' }],
    }),
  );
  const run = () =>
    spawnSync(
      process.execPath,
      ['scripts/regression-baseline.mjs', '--root=' + root, '--baseline=' + baseline],
      { encoding: 'utf8' },
    );
  try {
    writeFileSync(file, 'test("retained",()=>{});');
    assert.equal(run().status, 0);
    writeFileSync(file, 'test("changed",()=>{});');
    assert.equal(JSON.parse(run().stdout).missing.length, 1);
    for (const sample of [
      'test.skip("retained",()=>{});',
      'test.only("retained",()=>{});',
      'test("retained",{todo:true},()=>{});',
    ]) {
      writeFileSync(file, sample);
      assert.equal(run().status, 1);
      assert.equal(JSON.parse(run().stdout).disabled.length, 1);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
