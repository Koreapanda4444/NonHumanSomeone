import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from '../http-helper.js';
test('C55 temporary chat supports progress replay regenerate cancel and logout without durable turns', async (t) => {
  let entered!: () => void;
  const ready = new Promise<void>((r) => {
    entered = r;
  });
  const f = await httpFixture(t, undefined, {
    name: 'fake',
    generate: async (input) => {
      if (input.messages.at(-1)?.content === 'wait') {
        entered();
        await new Promise<void>((r) => input.signal!.addEventListener('abort', () => r()));
      }
      return { text: 'reply.', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const room = (await f.request('/rooms', 'POST', { name: 'ephemeral', kind: 'temporary' })).body;
  await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'first',
    text: 'hello',
  });
  await f.engine.drain();
  const first = f.engine.turns(String(room.id)).find((t) => t.role === 'assistant')!;
  assert.ok(f.engine.progress.since(String(room.id), 0).length >= 3);
  assert.equal(f.store.list('turns').length, 0);
  assert.equal(
    f.store.list<{ id: string; roomId: string }>('audit').filter((e) => e.roomId === room.id)
      .length,
    0,
  );
  assert.equal(
    (
      await f.request(`/turns/${encodeURIComponent(first.id)}/regenerate`, 'POST', {
        clientRequestId: 'regen',
      })
    ).status,
    202,
  );
  await f.engine.drain();
  assert.equal(f.engine.turns(String(room.id)).length, 4);
  const pending = (
    await f.request(`/rooms/${room.id}/messages`, 'POST', {
      clientRequestId: 'pending',
      text: 'wait',
    })
  ).body;
  await ready;
  assert.equal(
    (await f.request(`/turns/${encodeURIComponent(String(pending.turnId))}/cancel`, 'POST', {}))
      .status,
    200,
  );
  await f.engine.drain();
  assert.equal(f.engine.findTurn(String(pending.turnId))?.status, 'cancelled');
  await f.request('/session', 'DELETE');
  assert.equal(f.engine.turns(String(room.id)).length, 0);
  assert.equal(f.engine.progress.since(String(room.id), 0).length, 0);
});
