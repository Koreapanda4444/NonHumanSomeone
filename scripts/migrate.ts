import { acquireDataLock } from '../apps/server/src/data-lock.js';
import { readFileSync, statSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { LegacyMigration, type Mapping } from '../packages/storage/src/migration.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
const argument = (name: string) =>
  process.argv.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3);
const stateFile = argument('state'),
  mappingFile = argument('mapping'),
  settingsFile = argument('settings');
if (!stateFile || !mappingFile)
  throw Error('--state=SOURCE.json and --mapping=MAPPING.json are required');
function read(path: string) {
  if (statSync(path).size > 20 * 1024 * 1024) throw Error('Source too large');
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}
const destination = join(process.env.DATA_DIR ?? '.data', 'nhs.sqlite');
if (
  [stateFile, mappingFile, settingsFile]
    .filter(Boolean)
    .some((p) => realpathSync(p!) === resolve(destination))
)
  throw Error('Source and destination must differ');
const input = { state: read(stateFile), ...(settingsFile ? { settings: read(settingsFile) } : {}) },
  mapping = read(mappingFile) as Mapping;
const release = await acquireDataLock(process.env.DATA_DIR ?? '.data');
const store = new SqliteRepository(destination);
try {
  if (!store.get('characters', 'heesu')) new CharacterCatalog(store).create(heesu);
  const migration = new LegacyMigration(store),
    preview = migration.preview(input, mapping);
  console.log(
    JSON.stringify(
      {
        mode: process.argv.includes('--apply') ? 'apply' : 'preview',
        convertible: preview.convertible,
        skipped: preview.skipped,
        conflicts: preview.conflicts,
        alreadyApplied: preview.alreadyApplied,
        reasons: preview.reasons,
      },
      null,
      2,
    ),
  );
  if (process.argv.includes('--apply'))
    console.log(JSON.stringify(migration.apply(input, mapping)));
} finally {
  store.close();
  await release();
}
