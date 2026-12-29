import { acquireDataLock } from '../apps/server/src/data-lock.js';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { RevocationJournal } from '../packages/storage/src/journal.js';
import { MediaService } from '../packages/storage/src/media.js';
import { Backups } from '../packages/storage/src/backup.js';
import { createObjects } from '../apps/server/src/storage-config.js';
const data = process.env.DATA_DIR ?? '.data';
const release = await acquireDataLock(data);
const journal = new RevocationJournal(join(data, 'revocations.jsonl'));
const store = new SqliteRepository(join(data, 'nhs.sqlite'), journal);
try {
  const objects = createObjects(data),
    media = new MediaService(store, objects.selected, undefined, [objects.local]);
  const backups = new Backups(store, media, join(data, 'backups'));
  const result = await backups.create();
  console.log(
    JSON.stringify({
      id: result.id,
      createdAt: result.createdAt,
      files: result.files.length,
      journalSequence: result.journalEnd,
    }),
  );
} finally {
  store.close();
  await release();
}
