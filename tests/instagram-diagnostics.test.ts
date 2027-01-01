import test from 'node:test';
import assert from 'node:assert/strict';
import { InstagramDiagnostics } from '../apps/server/src/instagram-diagnostics.js';
import { httpFixture } from './http-helper.js';
test('C174 unconfigured, isolated mock, account identity and conversation permission are independent; no implicit network or send', async () => {
  let calls = 0;
  const empty = new InstagramDiagnostics(
    () => ({}),
    async () => {
      calls++;
      throw Error('must not call');
    },
    true,
  );
  assert.equal(empty.snapshot().configuration, 'unconfigured');
  assert.equal(empty.snapshot().networkChecked, false);
  assert.equal(calls, 0);
  const absent = await empty.run('account', true);
  assert.equal(absent.status, 'unconfigured');
  assert.equal(absent.actualReadAttempted, false);
  assert.equal(calls, 0);
  const mock = await empty.run('mock');
  assert.equal(mock.status, 'passed');
  assert.equal(mock.sent, 1);
  assert.equal(mock.simulated, true);
  assert.equal(mock.externalAuthenticationVerified, false);
  assert.equal(mock.liveRoundTrip, 'unverified');
  assert.equal(mock.liveAccountPermissions, 'unverified');
  assert.equal(calls, 0);
  await assert.rejects(() => empty.run('account'), /Explicit/);
});
test('C174 read-only probes check exact account and conversation access; mock transport cannot claim real authentication or transfer', async () => {
  let token = 'synthetic-secret-token',
    calls = 0;
  const diag = new InstagramDiagnostics(
    () => ({
      INSTAGRAM_ACCOUNT_ID: 'synthetic-account',
      META_ACCESS_TOKEN: token,
      META_GRAPH_VERSION: 'v99.0',
    }),
    async (url, init) => {
      calls++;
      assert.equal(init?.method, 'GET');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + token);
      assert.equal(init?.redirect, 'error');
      assert.equal(String(url).includes('access_token='), false);
      return String(url).includes('/conversations?')
        ? Response.json({ data: [{ id: 'private-conversation-canary' }] })
        : Response.json({ id: 'synthetic-account' });
    },
    true,
  );
  assert.equal(diag.snapshot().configuration, 'configured-unverified');
  assert.equal(calls, 0);
  const result = await diag.run('account', true);
  assert.equal(calls, 2);
  assert.equal(result.status, 'partial');
  assert.equal(result.checks.accountIdentity, 'passed');
  assert.equal(result.checks.conversationRead, 'passed');
  assert.equal(result.externalAuthenticationVerified, false);
  assert.equal(result.checks.textSend, 'unverified');
  assert.equal(result.checks.imageSend, 'unverified');
  assert.doesNotMatch(
    JSON.stringify(diag.snapshot()),
    /synthetic-secret-token|private-conversation-canary/,
  );
  assert.equal(diag.snapshot().results[0]!.current, true);
  token = 'rotated-synthetic-token';
  assert.equal(diag.snapshot().results[0]!.current, false);
});
test('C174 mismatched identity stops further reads and permission failures remain sanitized partial evidence', async () => {
  const env = () => ({
    INSTAGRAM_ACCOUNT_ID: 'account',
    META_ACCESS_TOKEN: 'synthetic',
    META_GRAPH_VERSION: 'v99.0',
  });
  let calls = 0;
  const mismatch = new InstagramDiagnostics(
    env,
    async () => {
      calls++;
      return Response.json({ id: 'wrong' });
    },
    true,
  );
  assert.equal((await mismatch.run('account', true)).category, 'account_mismatch');
  assert.equal(calls, 1);
  const denied = new InstagramDiagnostics(
    env,
    async (url) =>
      String(url).includes('/conversations?')
        ? Response.json({ error: 'PRIVATE_TOKEN_DETAILS' }, { status: 403 })
        : Response.json({ id: 'account' }),
    true,
  );
  const result = await denied.run('account', true);
  assert.equal(result.status, 'partial');
  assert.equal(result.checks.accountIdentity, 'passed');
  assert.equal(result.checks.conversationRead, 'unverified');
  assert.equal(result.category, 'authentication_or_permission');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_TOKEN_DETAILS/);
});
test('C174 owner API performs an explicit mock but denies ordinary actors and refuses unapproved account reads', async (t) => {
  const f = await httpFixture(t, () => ({
    instagramDiagnostics: new InstagramDiagnostics(
      () => ({}),
      async () => {
        throw Error('must not call');
      },
      true,
    ),
  }));
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  assert.equal(
    (await f.request('/admin/instagram/diagnostics')).body.configuration,
    'unconfigured',
  );
  const result = await f.request('/admin/instagram/diagnostics', 'POST', { mode: 'mock' });
  assert.equal(result.body.simulated, true);
  assert.equal(result.body.checks.mockRoundTrip, 'passed');
  assert.equal(
    (await f.request('/admin/instagram/diagnostics', 'POST', { mode: 'account' })).status,
    400,
  );
  const other = f.auth.createUser('member', 'synthetic-passphrase', 'member');
  assert.equal(
    (
      await f.request(
        '/admin/instagram/diagnostics',
        'GET',
        undefined,
        'nhs=' + f.auth.session(other.id).token,
      )
    ).status,
    403,
  );
});
