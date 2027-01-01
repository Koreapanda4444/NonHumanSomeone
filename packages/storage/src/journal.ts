import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { Entity, Table } from '../../core/src/ports.js';
import { tables } from './index.js';
const tableSchema = z.custom<Table>(
  (value) => typeof value === 'string' && tables.includes(value as Table),
);
const changeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('remove'), table: tableSchema, id: z.string() }),
  z.object({ kind: z.literal('memory_window'), id: z.string(), validUntil: z.number().finite() }),
  z.object({ kind: z.literal('redact'), table: tableSchema, id: z.string() }),
  z.object({
    kind: z.literal('participation'),
    id: z.string(),
    actorId: z.string(),
    scope: z.enum(['global', 'guild', 'room']),
    scopeId: z.string(),
  }),
  z.object({
    kind: z.literal('expire'),
    table: tableSchema,
    id: z.string(),
    expiresAt: z.number().finite(),
  }),
  z.object({ kind: z.literal('unlink'), id: z.string(), identityId: z.string().optional() }),
  z.object({ kind: z.literal('identity'), id: z.string() }),
  z.object({ kind: z.literal('grant'), id: z.string() }),
  z.object({ kind: z.literal('schedule'), id: z.string() }),
  z.object({
    kind: z.literal('rating'),
    table: z.enum(['rooms', 'settings']),
    id: z.string(),
    value: z.number(),
  }),
]);
export type Restriction = z.infer<typeof changeSchema>;
export interface JournalRow {
  sequence: number;
  at: number;
  change: Restriction;
  previous: string;
  hash: string;
}
const rowSchema = z.object({
  sequence: z.number().int().positive(),
  at: z.number().finite(),
  change: changeSchema,
  previous: z.string(),
  hash: z.string(),
});
const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function verifyJournal(file: string, headFile: string) {
  const head = z
    .object({ sequence: z.number().int().nonnegative(), hash: z.string() })
    .parse(JSON.parse(readFileSync(headFile, 'utf8')));
  const raw = readFileSync(file, 'utf8');
  if (raw && !raw.endsWith('\n')) throw Error('Journal is truncated');
  const rows = raw
    .split('\n')
    .filter(Boolean)
    .map((line) => rowSchema.parse(JSON.parse(line)));
  let sequence = 0,
    previous = '';
  for (const row of rows) {
    const { hash, ...payload } = row;
    if (row.sequence !== ++sequence || row.previous !== previous || fingerprint(payload) !== hash)
      throw Error('Journal integrity check failed');
    previous = hash;
  }
  if (head.sequence !== sequence || head.hash !== previous)
    throw Error('Latest journal head does not match the log');
  return { rows, sequence, hash: previous };
}
export class RevocationJournal {
  sequence = 0;
  hash = '';
  readonly headFile: string;
  constructor(
    readonly file: string,
    private now = () => Date.now(),
  ) {
    this.headFile = file + '.head';
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (!existsSync(file) && !existsSync(this.headFile)) {
      writeFileSync(file, '', { mode: 0o600 });
      this.writeHead();
    }
    const state = verifyJournal(file, this.headFile);
    this.sequence = state.sequence;
    this.hash = state.hash;
  }
  private writeHead() {
    const temporary = this.headFile + '.tmp';
    writeFileSync(temporary, JSON.stringify({ sequence: this.sequence, hash: this.hash }) + '\n', {
      mode: 0o600,
    });
    const fd = openSync(temporary, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, this.headFile);
  }
  record(change: Restriction) {
    const payload = {
      sequence: this.sequence + 1,
      at: this.now(),
      change: changeSchema.parse(change),
      previous: this.hash,
    };
    const hash = fingerprint(payload);
    appendFileSync(this.file, JSON.stringify({ ...payload, hash }) + '\n', { mode: 0o600 });
    const fd = openSync(this.file, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.sequence = payload.sequence;
    this.hash = hash;
    this.writeHead();
  }
  observe(action: 'put' | 'remove', table: Table, id: string, value?: Entity, old?: Entity) {
    const row = value as (Entity & Record<string, unknown>) | undefined;
    const before = old as (Entity & Record<string, unknown>) | undefined;
    if (action === 'remove') {
      if (
        [
          'rooms',
          'turns',
          'memories',
          'summaries',
          'media',
          'memory_sources',
          'interaction_states',
        ].includes(table)
      )
        this.record({ kind: 'remove', table, id });
      else if (
        table === 'settings' &&
        /^(?:memory-vector:|actor-interaction|conversation-preference:|memory-cache:|summary-cache:)/u.test(
          id,
        )
      )
        this.record({ kind: 'remove', table, id });
      else if (table === 'grants') this.record({ kind: 'grant', id });
      return;
    }
    if (!row) return;
    if (
      table === 'settings' &&
      id.startsWith('participation-personal:') &&
      row.automatic === false &&
      typeof row.actorId === 'string' &&
      typeof row.scopeId === 'string' &&
      ['global', 'guild', 'room'].includes(String(row.scope))
    )
      this.record({
        kind: 'participation',
        id,
        actorId: row.actorId,
        scope: row.scope as 'global' | 'guild' | 'room',
        scopeId: row.scopeId,
      });
    if (
      table === 'tombstones' &&
      typeof row.table === 'string' &&
      tables.includes(row.table as Table) &&
      typeof row.entityId === 'string'
    ) {
      if (row.deleted === true)
        this.record({ kind: 'remove', table: row.table as Table, id: row.entityId });
      else this.record({ kind: 'redact', table: row.table as Table, id: row.entityId });
      return;
    }
    if (
      ['memories', 'summaries'].includes(table) &&
      ['deleted', 'superseded'].includes(String(row.status))
    )
      this.record({ kind: 'remove', table, id });
    if (table === 'summaries' && before?.status === 'approved' && row.status !== 'approved')
      this.record({ kind: 'remove', table, id });
    if (table === 'memories' && ['cancelled', 'recheck'].includes(String(row.status)))
      this.record({ kind: 'remove', table, id });
    if (
      table === 'memories' &&
      typeof row.validUntil === 'number' &&
      row.validUntil < (typeof before?.validUntil === 'number' ? before.validUntil : Infinity)
    )
      this.record({ kind: 'memory_window', id, validUntil: row.validUntil });
    if (table === 'turns' && row.deleted === true) this.record({ kind: 'redact', table, id });
    if (
      table === 'inbox' &&
      row.event &&
      typeof row.event === 'object' &&
      (row.event as { text?: string }).text === ''
    )
      this.record({ kind: 'redact', table, id });
    if (table === 'memory_sources' && row.text === '') this.record({ kind: 'redact', table, id });
    if (
      ['memories', 'summaries', 'media'].includes(table) &&
      typeof row.expiresAt === 'number' &&
      row.pinned !== true &&
      typeof before?.expiresAt === 'number' &&
      row.expiresAt < before.expiresAt
    )
      this.record({ kind: 'expire', table, id, expiresAt: row.expiresAt });
    if (table === 'links' && row.status === 'revoked')
      this.record({
        kind: 'unlink',
        id,
        ...(typeof row.identityId === 'string' ? { identityId: row.identityId } : {}),
      });
    if (table === 'identities' && row.active === false) this.record({ kind: 'identity', id });
    if (table === 'grants' && row.active === false) this.record({ kind: 'grant', id });
    if (table === 'schedules' && (row.status === 'cancelled' || row.consent === false))
      this.record({ kind: 'schedule', id });
    if (
      table === 'rooms' &&
      typeof row.rating === 'number' &&
      typeof before?.rating === 'number' &&
      row.rating < before.rating
    )
      this.record({ kind: 'rating', table: 'rooms', id, value: row.rating });
    if (
      table === 'settings' &&
      (id === 'server-rating' || id.startsWith('user-rating:')) &&
      typeof row.value === 'number' &&
      (typeof before?.value !== 'number' || row.value < before.value)
    )
      this.record({ kind: 'rating', table: 'settings', id, value: row.value });
  }
}
