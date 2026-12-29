import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { PlatformManager } from '../apps/server/src/platforms.js';
test('C45 one platform startup failure and stop never disables the other platform', async () => {
  const s = new SqliteRepository(),
    p = new PlatformManager(s);
  let stopped = 0;
  p.register('discord', async () => {
    throw Error('synthetic network failure');
  });
  p.register('instagram', async () => ({
    stop: () => {
      stopped++;
    },
    send: async () => 'id',
  }));
  await p.setEnabled('discord', true);
  await p.setEnabled('instagram', true);
  assert.equal(p.snapshot().discord?.connection, 'error');
  assert.equal(p.snapshot().instagram?.connection, 'connected');
  await p.setEnabled('discord', false);
  assert.equal(p.snapshot().instagram?.connection, 'connected');
  assert.equal(p.snapshot().web?.connection, 'local');
  await p.stop();
  assert.equal(stopped, 1);
  s.close();
});
