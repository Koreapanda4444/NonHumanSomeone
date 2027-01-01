import { backup, DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { SqliteRepository, tables } from './index.js';
import { verifyJournal, type Restriction } from './journal.js';
import type { Media, MediaService } from './media.js';
import type { Repository, Room, Table } from '../../core/src/ports.js';
import type { Turn } from '../../core/src/engine.js';
import { deleteRoom } from '../../core/src/room-lifecycle.js';
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const uuid = z.string().regex(/^[a-f0-9-]{36}$/);
const manifestSchema = z.object({
  format: z.literal(1),
  id: z.string().regex(/^backup-[a-f0-9-]{36}$/),
  createdAt: z.number(),
  snapshotHash: z.string(),
  journalStart: z.number().int().nonnegative(),
  journalEnd: z.number().int().nonnegative(),
  files: z.array(z.object({ id: uuid, hash: z.string(), size: z.number().int().nonnegative() })),
});
export type BackupManifest = z.infer<typeof manifestSchema>;
function redact(store: Repository, table: Table, id: string) {
  const row = store.get<{ id: string; sourceEventId?: string; event?: Record<string, unknown> }>(
    table,
    id,
  );
  if (!row) return;
  if (table === 'inbox')
    store.put(table, {
      ...row,
      remoteAttachments: undefined,
      commandResult: undefined,
      event: {
        ...row.event,
        text: '',
        attachments: [],
        attachmentIssues: undefined,
        conversation: undefined,
      },
    });
  else {
    store.put(table, {
      ...row,
      text: '',
      confirmation: undefined,
      pieces: undefined,
      deleted: true,
      ...(table === 'memories' || table === 'summaries' ? { status: 'deleted' } : {}),
    });
    if (table === 'turns' && row.sourceEventId) redact(store, 'inbox', row.sourceEventId);
  }
  if (table === 'inbox' && !id.startsWith('instagram-webhook:'))
    redact(store, 'inbox', 'instagram-webhook:' + id);
  if (table === 'turns')
    for (const out of store.list<{ id: string; payloadRef?: string; status?: string }>('outbox'))
      if (out.payloadRef === id)
        store.put('outbox', {
          ...out,
          text: '',
          status: out.status === 'sent' ? 'sent' : 'cancelled',
        });
}
function removeRecord(store: Repository, table: Table, id: string) {
  if (table === 'rooms') {
    const room = store.get<Room>('rooms', id);
    if (room) deleteRoom(store, room, Date.now());
    return;
  }
  if (table === 'turns') redact(store, table, id);
  store.remove(table, id);
  if (table === 'memories' || table === 'summaries')
    store.remove('settings', 'memory-vector:' + id);
  if (table === 'memories' || table === 'summaries')
    for (const name of ['memory_sources', 'grants'] as const)
      for (const source of store.list<{ id: string; memoryId?: string }>(name))
        if (source.memoryId === id) store.remove(name, source.id);
}
export function applyRestriction(store: Repository, change: Restriction) {
  if (change.kind === 'memory_window') {
    const row = store.get<{ id: string; validUntil?: number }>('memories', change.id);
    if (row)
      store.put('memories', {
        ...row,
        validUntil: Math.min(row.validUntil ?? Infinity, change.validUntil),
      });
    return;
  }
  if (change.kind === 'participation') {
    const { kind: _, ...row } = change;
    store.put('settings', { ...row, automatic: false });
    return;
  }
  if (change.kind === 'remove') return removeRecord(store, change.table, change.id);
  if (change.kind === 'redact') return redact(store, change.table, change.id);
  if (change.kind === 'expire') {
    const row = store.get<{ id: string; expiresAt?: number }>(change.table, change.id);
    if (row)
      store.put(change.table, {
        ...row,
        expiresAt: Math.min(row.expiresAt ?? change.expiresAt, change.expiresAt),
      });
    return;
  }
  if (change.kind === 'rating') {
    const row = store.get<{ id: string; rating?: number; value?: number }>(change.table, change.id);
    if (row)
      store.put(
        change.table,
        change.table === 'rooms'
          ? { ...row, rating: Math.min(row.rating ?? 0, change.value) }
          : { ...row, value: Math.min(row.value ?? 0, change.value) },
      );
    return;
  }
  const table =
    change.kind === 'unlink'
      ? 'links'
      : change.kind === 'identity'
        ? 'identities'
        : change.kind === 'grant'
          ? 'grants'
          : 'schedules';
  const row = store.get<{ id: string }>(table, change.id);
  if (row)
    store.put(table, {
      ...row,
      ...(change.kind === 'unlink'
        ? { status: 'revoked' }
        : change.kind === 'schedule'
          ? { status: 'cancelled', consent: false }
          : { active: false }),
    });
  if (change.kind === 'unlink' && change.identityId)
    applyRestriction(store, { kind: 'identity', id: change.identityId });
}
export function expireRecords(store: Repository, now: number) {
  for (const table of ['turns', 'memories', 'summaries'] as const)
    for (const row of store.list<{ id: string; expiresAt: number }>(table))
      if (row.expiresAt <= now) removeRecord(store, table, row.id);
  for (const row of store.list<{
    id: string;
    event?: { occurredAt?: number; text?: string };
    receivedAt?: number;
  }>('inbox'))
    if ((row.event?.occurredAt ?? row.receivedAt ?? now) <= now - 30 * 86400000)
      redact(store, 'inbox', row.id);
  for (const table of ['sessions', 'invites'] as const)
    for (const row of store.list<{ id: string; expiresAt: number }>(table))
      if (row.expiresAt <= now) store.remove(table, row.id);
}
export class Backups {
  private creating = false;
  constructor(
    readonly store: SqliteRepository,
    readonly media: MediaService,
    readonly directory: string,
    private now = () => Date.now(),
  ) {
    if (!store.journal) throw Error('Backups require a durable revocation journal');
  }
  path(id: string) {
    if (!/^backup-[a-f0-9-]{36}$/.test(id)) throw Error('Invalid backup ID');
    return join(this.directory, id);
  }
  async create() {
    if (this.creating) throw Error('Backup already running');
    this.creating = true;
    const id = 'backup-' + randomUUID(),
      destination = this.path(id);
    try {
      await mkdir(join(destination, 'files'), { recursive: true, mode: 0o700 });
      const start = this.store.journal!.sequence;
      const database = join(destination, 'nhs.sqlite');
      await backup(this.store.db, database);
      await chmod(database, 0o600);
      const snapshot = new DatabaseSync(database, { readOnly: true });
      let objects: Media[];
      try {
        objects = snapshot
          .prepare('SELECT data FROM media')
          .all()
          .map((r) => JSON.parse(String(r.data)) as Media);
      } finally {
        snapshot.close();
      }
      const files: BackupManifest['files'] = [];
      for (const item of objects) {
        uuid.parse(item.id);
        if (item.expiresAt <= this.now()) continue;
        let bytes: Buffer;
        try {
          const backend = this.media.backends.get(item.backend);
          if (!backend) throw Error('Backup backend unavailable');
          bytes = await backend.get(item.key);
        } catch (error) {
          if (!this.store.get('media', item.id) || item.expiresAt <= this.now()) continue;
          throw error;
        }
        await writeFile(join(destination, 'files', item.id), bytes, { mode: 0o600 });
        files.push({ id: item.id, hash: digest(bytes), size: bytes.length });
      }
      const journal = verifyJournal(this.store.journal!.file, this.store.journal!.headFile);
      await copyFile(this.store.journal!.file, join(destination, 'revocations.jsonl'));
      await copyFile(this.store.journal!.headFile, join(destination, 'revocations.jsonl.head'));
      const manifest: BackupManifest = {
        format: 1,
        id,
        createdAt: this.now(),
        snapshotHash: digest(await readFile(database)),
        journalStart: start,
        journalEnd: journal.sequence,
        files,
      };
      await writeFile(
        join(destination, 'manifest.json'),
        JSON.stringify(manifest, null, 2) + '\n',
        { mode: 0o600 },
      );
      await chmod(join(destination, 'revocations.jsonl'), 0o600);
      await chmod(join(destination, 'revocations.jsonl.head'), 0o600);
      await this.prune();
      return manifest;
    } catch (e) {
      await rm(destination, { recursive: true, force: true });
      throw e;
    } finally {
      this.creating = false;
    }
  }
  async list() {
    if (!existsSync(this.directory)) return [];
    const result: BackupManifest[] = [];
    for (const item of await readdir(this.directory, { withFileTypes: true }))
      if (item.isDirectory() && /^backup-[a-f0-9-]{36}$/.test(item.name)) {
        try {
          result.push(
            manifestSchema.parse(
              JSON.parse(await readFile(join(this.path(item.name), 'manifest.json'), 'utf8')),
            ),
          );
        } catch {
          /* Incomplete backups are not offered for restore. */
        }
      }
    return result.sort((a, b) => b.createdAt - a.createdAt);
  }
  async prune() {
    for (const item of await this.list())
      if (item.createdAt < this.now() - 7 * 86400000)
        await rm(this.path(item.id), { recursive: true });
  }
  async verify(id: string) {
    return verifyBackup(this.path(id), this.store.journal!.file, this.store.journal!.headFile);
  }
}
export async function verifyBackup(directory: string, latestJournal: string, latestHead: string) {
  const manifest = manifestSchema.parse(
    JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8')),
  );
  if (digest(await readFile(join(directory, 'nhs.sqlite'))) !== manifest.snapshotHash)
    throw Error('Snapshot checksum mismatch');
  for (const file of manifest.files) {
    const bytes = await readFile(join(directory, 'files', file.id));
    if (bytes.length !== file.size || digest(bytes) !== file.hash)
      throw Error('Backup file checksum mismatch');
  }
  const journal = verifyJournal(latestJournal, latestHead);
  if (journal.sequence < manifest.journalEnd)
    throw Error('Latest revocation journal is older than this backup');
  return {
    manifest,
    journal,
    replay: journal.rows.filter((r) => r.sequence > manifest.journalStart),
  };
}
export async function restoreBackup(options: {
  directory: string;
  destination: string;
  latestJournal: string;
  latestHead: string;
  now?: number;
}) {
  const source = resolve(options.directory),
    destination = resolve(options.destination),
    latest = resolve(options.latestJournal);
  if (
    destination === source ||
    destination.startsWith(source + '/') ||
    latest === join(source, 'revocations.jsonl')
  )
    throw Error('Use a fresh destination and a separately preserved latest journal');
  if (existsSync(destination) && (await readdir(destination)).length)
    throw Error('Restore destination must be empty');
  const verified = await verifyBackup(source, options.latestJournal, options.latestHead),
    now = options.now ?? Date.now();
  const staging = destination + '.restoring-' + randomUUID();
  await mkdir(join(staging, 'media'), { recursive: true, mode: 0o700 });
  try {
    await copyFile(join(source, 'nhs.sqlite'), join(staging, 'nhs.sqlite'));
    await chmod(join(staging, 'nhs.sqlite'), 0o600);
    const store = new SqliteRepository(join(staging, 'nhs.sqlite'));
    try {
      store.transaction(() => {
        for (const entry of verified.replay) applyRestriction(store, entry.change);
        expireRecords(store, now);
        for (const table of ['sessions', 'invites'] as const)
          for (const row of store.list(table)) store.remove(table, row.id);
        for (const row of store.list<{ id: string; active: boolean }>('grants'))
          store.put('grants', { ...row, active: false });
        for (const row of store.list<{ id: string; platform: string }>('identities'))
          if (row.platform !== 'web') store.put('identities', { ...row, active: false });
        for (const row of store.list<{ id: string; status: string }>('links'))
          if (row.status !== 'revoked') store.put('links', { ...row, status: 'revoked' });
        for (const row of store.list<{ id: string; status: string }>('schedules'))
          if (row.status === 'queued' || row.status === 'sending')
            store.put('schedules', { ...row, status: 'cancelled', consent: false });
        for (const row of store.list<{ id: string; status: string }>('outbox'))
          if (row.status !== 'sent')
            store.put('outbox', {
              ...row,
              status: row.status === 'sending' ? 'unknown' : 'cancelled',
            });
        for (const row of store.list<Room>('rooms'))
          store.put('rooms', {
            ...row,
            segment: randomUUID(),
            policyVersion: row.policyVersion + 1,
          });
        for (const platform of ['web', 'discord', 'instagram'])
          store.put('settings', { id: 'platform:' + platform, enabled: false });
        store.put('settings', { id: 'voice-enabled', value: false });
        store.put('settings', { id: 'images-enabled', value: false });
        for (const row of store.list('settings'))
          if (row.id.startsWith('media-share:')) store.remove('settings', row.id);
      });
      for (const item of store.list<Media>('media')) {
        const file = verified.manifest.files.find((f) => f.id === item.id);
        if (!file || item.expiresAt <= now) {
          store.remove('media', item.id);
          continue;
        }
        await copyFile(join(source, 'files', item.id), join(staging, 'media', item.id));
        await chmod(join(staging, 'media', item.id), 0o600);
        store.put('media', { ...item, backend: 'local', key: item.id });
      }
      store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    } finally {
      store.close();
    }
    await copyFile(options.latestJournal, join(staging, 'revocations.jsonl'));
    await copyFile(options.latestHead, join(staging, 'revocations.jsonl.head'));
    await chmod(join(staging, 'revocations.jsonl'), 0o600);
    await chmod(join(staging, 'revocations.jsonl.head'), 0o600);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    if (existsSync(destination)) await rm(destination, { recursive: true });
    await rename(staging, destination);
    return {
      restored: true,
      replayedRestrictions: verified.replay.length,
      externalDeliveryEnabled: false,
    };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}
