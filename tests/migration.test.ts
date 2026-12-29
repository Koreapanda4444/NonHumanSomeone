import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { LegacyMigration } from '../packages/storage/src/migration.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C56 opt-in import previews counts preserves source and is idempotent without auto-merging public history', async () => {
  const s = new SqliteRepository();
  new Engine(s, { name: 'fake', generate: async () => ({ text: 'reply.', tokens: 1 }) });
  s.put('users', { id: 'u', name: 'owner' });
  const source = {
    state: {
      'discord:dm:external': {
        memoryUpdatedAt: '2026-12-29T00:00:00Z',
        previousResponseId: 'opaque',
        messages: [
          { role: 'user', content: 'hello' },
          { role: 'assistant', content: 'old reply' },
        ],
      },
      'instagram:unknown': 'opaque-only',
      'discord:guild:g:c:external': {
        memoryUpdatedAt: '2026-12-29T00:00:00Z',
        messages: [{ role: 'user', content: 'private-per-author' }],
      },
    },
    settings: {
      replyStyle: 'ignored-global',
      discordGuilds: { g: { replyStyle: 'short', botPersona: 'do-not-import' } },
      disabledDiscordGuildIds: ['other'],
    },
  };
  const before = JSON.stringify(source);
  const mapping = {
    ownerName: 'owner',
    includeMessages: true,
    includeGuildSettings: true,
    rooms: {
      'discord:dm:external': { platform: 'web' as const, externalUserId: 'external' },
      'instagram:unknown': { platform: 'instagram' as const, externalUserId: 'unknown' },
      'discord:guild:g:c:external': {
        platform: 'discord' as const,
        accountId: 'bot',
        externalRoomId: 'g:c',
        externalUserId: 'external',
      },
    },
  };
  const migration = new LegacyMigration(s, () => Date.parse('2026-12-29T01:00:00Z'));
  const preview = migration.preview(source, mapping);
  assert.equal(s.list('turns').length, 0);
  assert.equal(preview.rooms.length, 1);
  assert.ok(preview.skipped >= 3);
  assert.equal(migration.apply(source, mapping).applied, 4);
  assert.equal(migration.apply(source, mapping).applied, 0);
  assert.equal(s.list('turns').length, 2);
  assert.equal(
    s
      .list<{ id: string; status: string; role: string }>('turns')
      .find((t) => t.role === 'assistant')?.status,
    'unknown',
  );
  assert.equal(JSON.stringify(source), before);
  assert.equal(s.get<{ id: string; style: string }>('settings', 'discord-guild:g')?.style, 'short');
  assert.equal(s.get('settings', 'replyStyle'), undefined);
  const r = s.list<{ id: string; accountId: string }>('rooms')[0]!;
  const engine = new Engine(
    s,
    { name: 'fake', generate: async () => ({ text: 'new reply.', tokens: 1 }) },
    { now: () => Date.parse('2026-12-29T02:00:00Z') },
  );
  await engine.receive(
    incomingSchema.parse({
      platform: 'web',
      accountId: r.accountId,
      roomId: r.id,
      senderId: 'u',
      eventId: 'new',
      occurredAt: Date.parse('2026-12-29T02:00:00Z'),
      text: 'continue',
    }),
  );
  assert.equal(s.list('turns').length, 4);
  s.close();
});
