import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C116a private preferences invalidate a held temporary reply and the next temporary input inherits the new value without persisted messages', async (t) => {
  let entered!: () => void,
    release!: () => void,
    hold = true,
    sends = 0;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r)),
    inputs: ModelInput[] = [];
  const f = await httpFixture(t, undefined, {
    name: 'mock',
    generate: async (input) => {
      inputs.push(input);
      if (hold) {
        entered();
        await gate;
      }
      return { text: '확인한 답변이야.', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = (await f.request('/session')).body.user.id,
    room = (await f.request('/rooms', 'POST', { name: 'temporary', kind: 'temporary' })).body,
    path = `/rooms/${room.id}/conversation/preference`;
  await f.request(path, 'PATCH', { scope: 'private', value: { address: 'OLD_PRIVATE_ALIAS' } });
  const event = incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    senderId: actor,
    roomId: room.id,
    eventId: 'held',
    text: '현재 호칭을 확인해줘',
    occurredAt: Date.now(),
  });
  const work = f.engine.receive(event, async () => {
    sends++;
  });
  await ready;
  try {
    assert.match(inputs[0]!.system, /OLD_PRIVATE_ALIAS/);
    await f.request(path, 'PATCH', { scope: 'private', value: { address: 'NEW_PRIVATE_ALIAS' } });
  } finally {
    release();
  }
  assert.equal((await work)?.status, 'cancelled');
  assert.equal(sends, 0);
  hold = false;
  const next = await f.engine.receive(
    { ...event, eventId: 'next', occurredAt: Date.now() },
    async () => {
      sends++;
    },
  );
  assert.equal(next?.status, 'sent');
  assert.equal(sends, 1);
  assert.match(inputs.at(-1)!.system, /NEW_PRIVATE_ALIAS/);
  assert.doesNotMatch(inputs.at(-1)!.system, /OLD_PRIVATE_ALIAS/);
  f.engine.clearTemporary(actor);
  await f.engine.shutdown();
  assert.equal(f.store.list('turns').length, 0);
  assert.equal(f.store.list('interaction_states').length, 0);
});
