import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { Links } from '../packages/core/src/links.js';
import { MemoryService } from '../packages/core/src/memory.js';
import type { Room } from '../packages/core/src/ports.js';
test('C48 signed DM proof links Instagram without default sharing and revocation excludes derived history', async () => {
  const s = new SqliteRepository();
  const seen: string[] = [];
  const engine = new Engine(
    s,
    {
      name: 'fake',
      generate: async (x) => {
        const serialized = JSON.stringify(x);
        seen.push(serialized);
        return {
          text: serialized.includes('PRIVATE_CANARY') ? 'PRIVATE_CANARY.' : 'reply.',
          tokens: 1,
        };
      },
    },
    { now: () => 1000 },
  );
  const source = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'web',
    eventId: 'source',
    senderId: 'owner',
    occurredAt: 900,
    text: '게임 이야기',
  });
  await engine.receive(source);
  const room = s.get<Room>('rooms', 'web')!,
    memory = new MemoryService(s).propose(
      { actorId: 'owner', room, now: 1000, cap: 0 },
      '게임 PRIVATE_CANARY',
      ['["web","local","source"]:user'],
      true,
      ['게임'],
    );
  const links = new Links(s),
    issued = links.issue('owner', 'instagram', 1000);
  const webhook = new InstagramWebhook(
    s,
    'synthetic',
    'verify',
    new Set(['account']),
    () => true,
    () => 1000,
  );
  webhook.accept(
    Buffer.from(
      JSON.stringify({
        object: 'instagram',
        entry: [
          {
            id: 'account',
            messaging: [
              {
                sender: { id: 'external' },
                recipient: { id: 'account' },
                timestamp: 900,
                message: { mid: 'proof', text: '!link ' + issued.code },
              },
            ],
          },
        ],
      }),
    ),
  );
  assert.doesNotMatch(JSON.stringify(s.list('inbox')), new RegExp(issued.code));
  const active = links.confirm('owner', issued.link.id, 1000);
  const dm = incomingSchema.parse({
    platform: 'instagram',
    accountId: 'account',
    roomId: 'external',
    eventId: 'before',
    senderId: 'external',
    occurredAt: 900,
    text: '게임 이름',
  });
  await engine.receive(dm);
  assert.doesNotMatch(seen.at(-1)!, /PRIVATE_CANARY/);
  links.grant('owner', memory.id, active.identityId!);
  await engine.receive({ ...dm, eventId: 'shared' });
  assert.match(seen.at(-1)!, /PRIVATE_CANARY/);
  links.grant('owner', memory.id, active.identityId!, false);
  await engine.receive({ ...dm, eventId: 'revoked' });
  assert.doesNotMatch(seen.at(-1)!, /PRIVATE_CANARY/);
  links.unlink('owner', issued.link.id);
  s.close();
});
