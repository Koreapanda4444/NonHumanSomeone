import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { PlatformManager } from '../apps/server/src/platforms.js';
test('C177 owner reconnect API honors bounded delay, current state and permissions without native credentials', async (t) => {
  let manager!: PlatformManager,
    starts = 0;
  const f = await httpFixture(t, (s, e) => {
    manager = new PlatformManager(s, (p) => e.cancelPlatform(p));
    manager.register('discord', async () => {
      starts++;
      return { stop: () => {}, send: async () => 'synthetic' };
    });
    return { platforms: manager };
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  try {
    assert.equal(
      (await f.request('/admin/platforms/discord/reconnect', 'POST', { delayMs: 5 })).body
        .connection,
      'connected',
    );
    assert.equal(starts, 1);
    assert.equal(
      (await f.request('/admin/platforms/discord/reconnect', 'POST', { delayMs: 30001 })).status,
      400,
    );
    assert.equal((await f.request('/admin/platforms/web/reconnect', 'POST', {})).status, 400);
    const other = f.auth.createUser('member', 'synthetic-passphrase', 'member');
    assert.equal(
      (
        await f.request(
          '/admin/platforms/discord/reconnect',
          'POST',
          {},
          'nhs=' + f.auth.session(other.id).token,
        )
      ).status,
      403,
    );
    assert.equal(starts, 1);
  } finally {
    await manager.stop();
  }
});
