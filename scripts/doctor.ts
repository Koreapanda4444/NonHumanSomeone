import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import lockfile from 'proper-lockfile';
import { loadConfig } from '../apps/server/src/config.js';
import { verifyJournal } from '../packages/storage/src/journal.js';
const config = loadConfig();
const db = new DatabaseSync(':memory:');
const sqlite = db.prepare('SELECT sqlite_version() AS version').get()?.version;
db.close();
const journal = join(config.DATA_DIR, 'revocations.jsonl');
const checks = {
  node: Number(process.versions.node.split('.')[0]) >= 24,
  sqlite: typeof sqlite === 'string',
  webBuild: existsSync(resolve('apps/web/dist/index.html')),
  ffmpeg: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0,
  journal: !existsSync(journal) || Boolean(verifyJournal(journal, journal + '.head')),
  configuration: Object.keys(config.errors).length === 0,
};
const probe = process.argv.find((x) => x.startsWith('--url='))?.slice(6);
let http: number | undefined;
if (probe) {
  const url = new URL(probe);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error('Use a credential-free HTTP readiness URL');
  url.pathname = '/ready';
  url.search = '';
  url.hash = '';
  http = (await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })).status;
}
console.log(
  JSON.stringify({
    checks,
    provider: config.provider,
    externalPlatforms: { discord: Boolean(config.discord), instagram: config.instagram },
    dataLocked:
      existsSync(config.DATA_DIR) &&
      (await lockfile.check(join(config.DATA_DIR, 'writer'), { realpath: false, stale: 30000 })),
    ...(http ? { readinessStatus: http } : {}),
    externalCredentialsTested: false,
  }),
);
if (Object.values(checks).some((v) => !v) || (http !== undefined && http !== 200))
  process.exitCode = 1;
