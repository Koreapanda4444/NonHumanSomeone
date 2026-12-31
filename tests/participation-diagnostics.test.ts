import test from 'node:test';
import assert from 'node:assert/strict';
import { ParticipationDiagnostics } from '../packages/core/src/participation-diagnostics.js';
import { httpFixture } from './http-helper.js';
import { incomingSchema } from '../packages/core/src/types.js';
test('C84 diagnostics record behavior and actual calls without bodies, enforce owner access and expire', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'g:c',
    senderId: 'u',
    eventId: 'one',
    occurredAt: Date.now(),
    mentioned: true,
    direct: false,
    text: 'PRIVATE_CANARY_CONTENT',
  });
  const room = f.engine.roomFor(event);
  await f.engine.receive(event);
  const result = await f.request(
    '/admin/participation/decisions?roomId=' + encodeURIComponent(room.id),
  );
  assert.equal(result.status, 200);
  const rows = result.body as unknown as { generationCalled: boolean; behavior: string }[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.generationCalled, true);
  assert.equal(rows[0]!.behavior, 'REPLY');
  assert.equal(JSON.stringify(rows).includes(event.text), false);
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(other.id).token;
  assert.equal(
    (await f.request('/admin/participation/decisions', 'GET', undefined, cookie)).status,
    403,
  );
  assert.equal(
    (await f.request('/admin/participation/classifier', 'PUT', { enabled: true }, cookie)).status,
    403,
  );
  const diagnostics = new ParticipationDiagnostics(f.store);
  assert.equal(diagnostics.recent(Date.now() + 86400001).length, 0);
  assert.equal(
    f.store.list('settings').some((r) => r.id.startsWith('participation-decision:')),
    false,
  );
});
