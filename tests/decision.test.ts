import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../packages/core/src/decision.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
const e = incomingSchema.parse({
  platform: 'discord',
  accountId: 'a',
  roomId: 'r',
  senderId: 'u',
  eventId: 'e',
  occurredAt: 1,
  text: '다른 사람에게 질문',
  direct: false,
  otherTarget: true,
});
test('C25 other people bot loops paused channels and uninvited chat incur no generation', async () => {
  const p = { enabled: true, participation: true, initiative: 100, relevant: true };
  assert.equal(decide(e, p, 1000000).action, 'ignore');
  assert.equal(decide({ ...e, bot: true, direct: true }, p, 1000000).action, 'ignore');
  assert.equal(
    decide({ ...e, direct: true, otherTarget: false, text: '고마워' }, p, 1).action,
    'react',
  );
  const s = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(s, provider);
  await engine.receive(e);
  assert.equal(provider.calls, 0);
  assert.equal(s.list('turns').length, 1);
  s.close();
});
