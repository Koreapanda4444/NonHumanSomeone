import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('workspace uses strict isolated engine and local runtime exclusions', () => {
  assert.equal(JSON.parse(readFileSync('tsconfig.json', 'utf8')).compilerOptions.strict, true);
  assert.match(readFileSync('.gitignore', 'utf8'), /\.data\//);
});
