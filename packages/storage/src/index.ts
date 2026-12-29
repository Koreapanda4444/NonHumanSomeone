import type { RevocationJournal } from './journal.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Repository, Entity, Table } from '../../core/src/ports.js';
export const tables: Table[] = [
  'users',
  'identities',
  'links',
  'grants',
  'characters',
  'character_revisions',
  'bindings',
  'rooms',
  'members',
  'segments',
  'turns',
  'memories',
  'memory_sources',
  'summaries',
  'interaction_states',
  'schedules',
  'inbox',
  'outbox',
  'deliveries',
  'settings',
  'media',
  'usage',
  'audit',
  'sessions',
  'invites',
  'tombstones',
  'imports',
];
export class SqliteRepository implements Repository {
  readonly db: DatabaseSync;
  private depth = 0;
  constructor(
    filename = ':memory:',
    readonly journal?: RevocationJournal,
  ) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(filename);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
    this.migrate();
  }
  migrate() {
    this.transaction(() => {
      this.db.exec('CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY)');
      if (!this.db.prepare('SELECT version FROM migrations WHERE version=1').get()) {
        for (const table of tables)
          this.db.exec(
            `CREATE TABLE ${table}(id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK(json_valid(data)))`,
          );
        this.db.exec(
          "CREATE UNIQUE INDEX turn_sequence ON turns(json_extract(data,'$.roomId'),json_extract(data,'$.sequence')); INSERT INTO migrations VALUES(1)",
        );
      }
    });
  }
  private table(t: Table) {
    if (!tables.includes(t)) throw Error('Invalid table');
    return t;
  }
  get<T extends Entity>(table: Table, id: string): T | undefined {
    const row = this.db.prepare(`SELECT data FROM ${this.table(table)} WHERE id=?`).get(id);
    return row ? (JSON.parse(String(row.data)) as T) : undefined;
  }
  list<T extends Entity>(table: Table): T[] {
    return this.db
      .prepare(`SELECT data FROM ${this.table(table)} ORDER BY rowid`)
      .all()
      .map((row) => JSON.parse(String(row.data)) as T);
  }
  put<T extends Entity>(table: Table, value: T) {
    if (!value.id) throw Error('Missing entity ID');
    this.journal?.observe('put', table, value.id, value, this.get(table, value.id));
    this.db
      .prepare(
        `INSERT INTO ${this.table(table)}(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`,
      )
      .run(value.id, JSON.stringify(value));
  }
  remove(table: Table, id: string) {
    this.journal?.observe('remove', table, id);
    this.db.prepare(`DELETE FROM ${this.table(table)} WHERE id=?`).run(id);
  }
  transaction<T>(work: () => T): T {
    if (this.depth) return work();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const result = work();
      if (result && typeof (result as { then?: unknown }).then === 'function')
        throw Error('SQLite transactions must be synchronous');
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }
  close() {
    this.db.close();
  }
}
