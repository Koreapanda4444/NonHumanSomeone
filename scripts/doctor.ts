import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import lockfile from 'proper-lockfile';
import { loadConfig } from '../apps/server/src/config.js';
import { verifyJournal } from '../packages/storage/src/journal.js';
import { initialDiagnostics } from '../apps/server/src/diagnostics.js';
let config: ReturnType<typeof loadConfig> | undefined;
try {
  config = loadConfig();
} catch {
  /* Report configuration failure without echoing values. */
}
const dataDir = config?.DATA_DIR ?? process.env.DATA_DIR ?? '.data';
const saved: { discordEnabled?: boolean; imagesEnabled?: boolean } = {};
let savedSettingsReadable = true;
const path = join(dataDir, 'nhs.sqlite');
if (existsSync(path)) {
  let existing: DatabaseSync | undefined;
  try {
    existing = new DatabaseSync(path, { readOnly: true });
    for (const row of existing
      .prepare("SELECT data FROM settings WHERE id IN ('platform:discord','images-enabled')")
      .all()) {
      const value = JSON.parse(String(row.data)) as {
        id: string;
        enabled?: boolean;
        value?: boolean;
      };
      if (value.id === 'platform:discord' && typeof value.enabled === 'boolean')
        saved.discordEnabled = value.enabled;
      if (value.id === 'images-enabled' && typeof value.value === 'boolean')
        saved.imagesEnabled = value.value;
    }
  } catch {
    savedSettingsReadable = false;
  } finally {
    existing?.close();
  }
}
const diagnosis = initialDiagnostics(process.env, saved);
const db = new DatabaseSync(':memory:');
const sqlite = db.prepare('SELECT sqlite_version() AS version').get()?.version;
db.close();
const journal = join(dataDir, 'revocations.jsonl');
const checks = {
  node: Number(process.versions.node.split('.')[0]) >= 24,
  sqlite: typeof sqlite === 'string',
  webBuild: existsSync(resolve('apps/web/dist/index.html')),
  ffmpeg: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5000 }).status === 0,
  journal: !existsSync(journal) || Boolean(verifyJournal(journal, journal + '.head')),
  configuration: Boolean(config && Object.keys(config.errors).length === 0),
  savedSettingsReadable,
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
    provider: diagnosis.text.provider,
    diagnosis,
    externalPlatforms: { discord: Boolean(config?.discord), instagram: Boolean(config?.instagram) },
    dataLocked:
      existsSync(dataDir) &&
      (await lockfile.check(join(dataDir, 'writer'), { realpath: false, stale: 30000 })),
    ...(http ? { readinessStatus: http } : {}),
    externalCredentialsTested: false,
  }),
);
if (Object.values(checks).some((v) => !v) || (http !== undefined && http !== 200))
  process.exitCode = 1;
