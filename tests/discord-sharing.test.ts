import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { MemoryService } from '../packages/core/src/memory.js';
import { Links } from '../packages/core/src/links.js';
import type { Room } from '../packages/core/src/ports.js';
test('C38 linked Discord DM recalls only granted facts and public channels never see them', async () => {
  const s = new SqliteRepository();
  const seen: string[] = [];
  const engine = new Engine(s, {
    name: 'fake',
    generate: async (x) => {
      seen.push(JSON.stringify(x));
      return { text: 'reply.', tokens: 1 };
    },
  });
  const web = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'web',
    senderId: 'owner',
    eventId: 'source',
    occurredAt: 1,
    text: '게임 주제 이야기',
  });
  await engine.receive(web);
  const room = s.get<Room>('rooms', 'web')!;
  const memory = new MemoryService(s).propose(
    { actorId: 'owner', room, now: Date.now(), cap: 0 },
    '게임 이름 PRIVATE_CANARY',
    ['["web","local","source"]:user'],
    true,
    ['게임'],
  );
  const dm = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'dm',
    senderId: 'external',
    eventId: 'proof',
    occurredAt: 1,
    text: '게임 이름 알려줘',
  });
  const links = new Links(s),
    issued = links.issue('owner', 'discord', Date.now());
  links.verify(issued.code, dm, Date.now());
  const active = links.confirm('owner', issued.link.id, Date.now());
  await engine.receive({ ...dm, eventId: 'before' });
  assert.doesNotMatch(seen.at(-1)!, /PRIVATE_CANARY/);
  links.grant('owner', memory.id, active.identityId!);
  await engine.receive({ ...dm, eventId: 'after' });
  assert.match(seen.at(-1)!, /PRIVATE_CANARY/);
  await engine.receive({ ...dm, eventId: 'group', roomId: 'g:c', direct: false, mentioned: true });
  assert.doesNotMatch(seen.at(-1)!, /PRIVATE_CANARY/);
  links.unlink('owner', issued.link.id);
  s.close();
});
