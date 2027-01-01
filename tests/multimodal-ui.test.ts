import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { ImageController } from '../packages/core/src/images.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C161 a precise Web image proposal cancellation is owned and produces no paid image request', async (t) => {
  let generated = 0;
  const f = await httpFixture(t, (store, engine) => {
    store.put('settings', { id: 'images-enabled', value: true });
    const images = new ImageController(
      store,
      {
        name: 'synthetic',
        async generate() {
          generated++;
          return { bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), mime: 'image/png' };
        },
      },
      async () => 'synthetic-image',
    );
    engine.options.image = (e, r, signal) =>
      images.handle({
        actorId: e.senderId,
        room: r,
        text: e.text,
        confirmed: e.imageConfirmed,
        cap: 0,
        platform: 'web',
        deliverySupported: true,
        signal,
      });
    return { images };
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id,
    room = (await f.request('/rooms', 'POST', { name: 'images' })).body;
  const e = incomingSchema.parse({
    eventId: 'proposal',
    platform: 'web',
    accountId: 'local',
    roomId: room.id,
    senderId: actor,
    occurredAt: Date.now(),
    text: '고양이 사진 한 장',
  });
  await f.engine.receive(e);
  const proposal = f.engine.turns(room.id).find((x) => x.confirmation)!;
  assert.ok(proposal);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  f.store.put('members', { id: 'm-other', roomId: room.id, userId: other.id, role: 'member' });
  const path = '/turns/' + encodeURIComponent(proposal.id) + '/image-confirmation';
  assert.equal(
    (await f.request(path, 'POST', { decision: 'cancel' }, 'nhs=' + f.auth.session(other.id).token))
      .status,
    400,
  );
  assert.equal((await f.request(path, 'POST', { decision: 'cancel' })).body.state, 'cancelled');
  await f.engine.receive({
    ...e,
    eventId: 'stale-confirm',
    text: proposal.confirmation!.text,
    imageConfirmed: true,
  });
  assert.equal(generated, 0);
  assert.equal(f.engine.findTurn(proposal.id)!.confirmation!.state, 'cancelled');
});
