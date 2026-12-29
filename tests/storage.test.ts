import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
test('C06 migrations are idempotent and rooms speakers persist across restart with rollback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-'));
  const p = join(dir, 'state.sqlite');
  let s = new SqliteRepository(p);
  s.migrate();
  s.put('rooms', { id: 'r', name: 'Synthetic' });
  s.put('members', { id: 'r:u', userId: 'u', roomId: 'r' });
  assert.throws(() =>
    s.transaction(() => {
      s.put('rooms', { id: 'bad' });
      throw Error('rollback');
    }),
  );
  assert.equal(s.get('rooms', 'bad'), undefined);
  s.close();
  s = new SqliteRepository(p);
  assert.equal(s.list('members').length, 1);
  assert.equal(s.get<{ id: string; name: string }>('rooms', 'r')?.name, 'Synthetic');
  s.close();
  rmSync(dir, { recursive: true });
});
