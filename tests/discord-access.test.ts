import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import {
  DiscordAdapter,
  type DiscordInput,
  type DiscordPolicy,
} from '../packages/adapters/src/discord/adapter.js';
import { DiscordAccess } from '../packages/adapters/src/discord/access.js';
test('C169 granular native user/role permissions and guild/channel character assignments survive restart; live role loss denies', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-discord-access-')),
    path = join(dir, 'db.sqlite');
  let s = new SqliteRepository(path);
  const policy: DiscordPolicy = {
    guilds: new Set(['g']),
    channels: new Set(['c', 'd']),
    dmUsers: new Set(),
    admins: new Set(['root']),
    adminRoles: new Set(),
  };
  let e = new Engine(s, new MockProvider()),
    a = new DiscordAdapter(e, policy, 0);
  let n = 0;
  const base: DiscordInput = {
    id: 'access-check',
    accountId: 'bot',
    senderId: 'root',
    guildId: 'g',
    channelId: 'c',
    text: '',
    bot: false,
    mentioned: false,
    send: async () => 'remote',
  };
  const cmd = (text: string, extra: Partial<DiscordInput> = {}) =>
    a.handle({ ...base, ...extra, id: String(++n), text });
  try {
    new CharacterCatalog(s).clone('heesu', 'guide');
    new CharacterCatalog(s).clone('heesu', 'observer');
    assert.match(String(await cmd('!persona guide', { senderId: 'unassigned' })), /관리자/);
    await cmd('!persona guide');
    await cmd('!persona channel observer');
    const own = JSON.stringify(['discord', 'bot', 'g:c', '']),
      other = JSON.stringify(['discord', 'bot', 'g:d', '']);
    await cmd('!status', { channelId: 'd' });
    assert.equal(
      s.get<import('../packages/core/src/ports.js').Room>('rooms', own)?.characterId,
      'observer',
    );
    assert.equal(
      s.get<import('../packages/core/src/ports.js').Room>('rooms', other)?.characterId,
      'guide',
    );
    await cmd('!access grant channel role editors character participation');
    await cmd('!access grant guild user stylist style');
    assert.match(
      String(await cmd('!persona channel guide', { senderId: 'member', roles: ['editors'] })),
      /채널 캐릭터/,
    );
    assert.match(
      String(await cmd('!persona observer', { senderId: 'member', roles: ['editors'] })),
      /관리자/,
    );
    assert.match(
      String(await cmd('!persona channel observer', { senderId: 'member', roles: [] })),
      /관리자/,
    );
    assert.match(
      String(
        await cmd('!persona channel observer', {
          senderId: 'member',
          roles: ['editors'],
          channelId: 'd',
        }),
      ),
      /관리자/,
    );
    assert.match(
      String(
        await cmd('!access grant guild user member server', {
          senderId: 'member',
          roles: ['editors'],
        }),
      ),
      /초기 관리자/,
    );
    a.stop();
    await e.shutdown();
    s.close();
    s = new SqliteRepository(path);
    e = new Engine(s, new MockProvider());
    a = new DiscordAdapter(e, policy, 0);
    assert.match(
      String(await cmd('!persona channel observer', { senderId: 'member', roles: ['editors'] })),
      /채널 캐릭터/,
    );
    assert.equal(
      s.get<import('../packages/core/src/ports.js').Room>('rooms', own)?.characterId,
      'observer',
    );
    assert.equal(
      s.get<import('../packages/core/src/ports.js').Room>('rooms', other)?.characterId,
      'guide',
    );
    assert.match(String(await cmd('!style rich', { senderId: 'stylist' })), /rich/);
    assert.match(String(await cmd('!image on', { senderId: 'stylist' })), /관리자/);
    await cmd('!persona channel inherit');
    assert.equal(
      s.get<import('../packages/core/src/ports.js').Room>('rooms', own)?.characterId,
      'guide',
    );
    await cmd('!access revoke channel role editors');
    assert.equal(
      new DiscordAccess(s, policy).can(
        { ...base, senderId: 'member', roles: ['editors'] },
        'character',
      ),
      false,
    );
  } finally {
    a.stop();
    await e.shutdown();
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
