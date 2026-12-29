import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { httpFixture } from './http-helper.js';
import { LocalObjects, MediaService } from '../packages/storage/src/media.js';
import { configureImages } from '../apps/server/src/image-runtime.js';
import { ImageController } from '../packages/core/src/images.js';
import type { ModelInput } from '../packages/core/src/types.js';
test('C52 authorized file inputs reach the model and generated images become protected Web attachments', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-file-api-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seen: ModelInput[] = [];
  let generated = 0;
  const f = await httpFixture(
    t,
    (store, engine) => {
      const media = new MediaService(store, new LocalObjects(dir));
      configureImages(engine, media, false);
      const images = new ImageController(
        store,
        {
          name: 'fake-image',
          generate: async () => {
            generated++;
            return { bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), mime: 'image/png' };
          },
        },
        async (actor, room, bytes, mime) =>
          (await media.create(actor, room.id, Buffer.from(bytes), mime, 'generated.png')).id,
      );
      store.put('settings', { id: 'images-enabled', value: true });
      engine.options.image = (event, room, signal) =>
        images.handle({
          actorId: event.senderId,
          room,
          text: event.text,
          confirmed: event.imageConfirmed,
          cap: 0,
          platform: event.platform,
          deliverySupported: true,
          signal,
        });
      return { media, images };
    },
    {
      name: 'spy',
      generate: async (input) => {
        seen.push(input);
        return { text: 'reply.', tokens: 1 };
      },
    },
  );
  const owner = (
    await f.request('/session/setup', 'POST', {
      name: 'owner',
      password: 'synthetic-passphrase',
      setupToken: 'synthetic-setup',
    })
  ).body;
  const room = (await f.request('/rooms', 'POST', { name: 'files' })).body;
  const cookie = 'nhs=' + f.auth.session(String(owner.id)).token;
  const upload = await fetch(f.url + '/api/v1/media', {
    method: 'POST',
    headers: {
      Cookie: cookie,
      'X-NHS-Request': '1',
      'Content-Type': 'text/plain',
      'X-Room-ID': String(room.id),
      'X-File-Name': 'sample.txt',
    },
    body: 'FILE_CANARY',
  });
  assert.equal(upload.status, 201);
  const file = (await upload.json()) as { id: string; mime: string };
  await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'file',
    text: '문서 내용 확인',
    attachments: [file],
  });
  await f.engine.inbox.queue.drain();
  assert.match(JSON.stringify(seen.at(-1)), /FILE_CANARY/);
  await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'image',
    text: '고양이 그림 만들어줘',
  });
  await f.engine.inbox.queue.drain();
  assert.equal(generated, 1);
  const turn = f.engine.turns(String(room.id)).at(-1)!;
  assert.equal(turn.attachmentIds?.length, 1);
  assert.equal(
    (
      await fetch(f.url + '/api/v1/media/' + turn.attachmentIds![0], {
        headers: { Cookie: cookie },
      })
    ).status,
    200,
  );
  const outsider = f.auth.createUser('outsider', 'synthetic-passphrase', 'member');
  assert.equal(
    (
      await fetch(f.url + '/api/v1/media/' + turn.attachmentIds![0], {
        headers: { Cookie: 'nhs=' + f.auth.session(outsider.id).token },
      })
    ).status,
    404,
  );
});
