import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(`${dir}/${e.name}`)
      : e.name.endsWith('.test.ts')
        ? [`${dir}/${e.name}`]
        : [],
  );
}
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files('tests')], {
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
