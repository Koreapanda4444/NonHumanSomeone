import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../../packages/storage/src/index.js';
import { Engine } from '../../packages/core/src/engine.js';
import { incomingSchema, eventKey } from '../../packages/core/src/types.js';
import { MemoryService } from '../../packages/core/src/memory.js';
import type { Room } from '../../packages/core/src/ports.js';
test('C55 group members cannot use memory deletion to erase another person source', async () => {
  const s = new SqliteRepository(),
    engine = new Engine(
      s,
      { name: 'fake', generate: async () => ({ text: 'reply.', tokens: 1 }) },
      { now: () => 1000 },
    );
  const x = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: 'u',
    occurredAt: 1000,
    text: 'u-owned source',
    direct: false,
    mentioned: true,
  });
  engine.roomFor(x);
  s.put('members', { id: 'v', roomId: 'r', userId: 'v', role: 'member' });
  await engine.receive(x);
  const y = { ...x, senderId: 'v', eventId: 'v', text: 'v-owned source' };
  await engine.receive(y);
  const room = s.get<Room>('rooms', 'r')!,
    service = new MemoryService(s),
    context = { actorId: 'v', room, now: 1000, cap: 0 as const };
  assert.throws(() => service.propose(context, 'forged fact', [eventKey(x) + ':user'], true));
  const own = service.propose(context, 'v fact', [eventKey(y) + ':user'], true);
  service.delete(context, own.id);
  assert.equal(engine.findTurn(eventKey(x) + ':user')?.text, 'u-owned source');
  assert.equal(engine.findTurn(eventKey(x) + ':user')?.deleted, undefined);
  assert.equal(engine.findTurn(eventKey(y) + ':user')?.deleted, true);
  assert.equal(s.get<Room>('rooms', 'r')?.segment, room.segment);
  s.close();
});
