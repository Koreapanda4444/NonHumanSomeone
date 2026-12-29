import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C32 owner diagnostics expose categories and usage without private payloads or credentials', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  f.store.put('outbox', {
    id: 'uncertain',
    status: 'unknown',
    text: 'PRIVATE MESSAGE',
    destination: { platform: 'discord' },
    payloadRef: 'missing',
  });
  const response = await f.request('/admin/deliveries');
  assert.doesNotMatch(JSON.stringify(response.body), /PRIVATE MESSAGE|password|apiKey/);
  assert.equal(
    (
      await f.request('/admin/deliveries/uncertain', 'PATCH', {
        status: 'sent',
        remoteId: 'synthetic-remote',
      })
    ).body.resent,
    false,
  );
  assert.equal(
    (await f.request('/admin/settings', 'PATCH', { apiKey: 'must reject' })).status,
    400,
  );
  const u = f.auth.createUser('u', 'synthetic-passphrase', 'member');
  assert.equal(
    (await f.request('/admin/status', 'GET', undefined, 'nhs=' + f.auth.session(u.id).token))
      .status,
    403,
  );
});
