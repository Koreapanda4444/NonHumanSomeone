import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { integrationCheck, integrationOptions, components } from '../scripts/integration-check.js';
import { httpFixture } from './http-helper.js';
test('C183 default checks are seven explicitly unverified components with no network or credential reads', async () => {
  let io = 0;
  const deps = {
    transport: async () => {
      io++;
      throw Error('Unexpected network');
    },
    readCookie: () => {
      io++;
      return 'secret';
    },
  };
  const result = await integrationCheck({}, deps);
  assert.equal(result.results.length, 7);
  assert.deepEqual(
    result.results.map((r) => r.component),
    [...components],
  );
  assert.equal(result.summary.unverified, 7);
  assert.ok(
    result.results.every(
      (r) =>
        !r.actualCallAttempted && !r.externalDeliveryVerified && !r.externalAuthenticationVerified,
    ),
  );
  await integrationCheck({ component: 'text', mode: 'live' }, deps);
  assert.equal(io, 0);
  assert.throws(() => integrationOptions(['--component=text', '--component=image']));
  assert.throws(() => integrationOptions(['--unknown=1']));
  await assert.rejects(integrationCheck({ mode: 'live' }));
  await assert.rejects(integrationCheck({ component: 'text', allowCall: true }));
  await assert.rejects(integrationCheck({ target: 'https://user:secret@example.test' }));
});
test('C183 real local owner API reuses mock diagnostics and distinguishes simulated live inference from real authentication or delivery', async (t) => {
  let calls = 0;
  const f = await httpFixture(t, () => ({ diagnosticSimulation: true }), {
    name: 'openai',
    modelId: 'synthetic',
    generate: async () => {
      calls++;
      return { text: 'PRIVATE_RESPONSE_CANARY', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = (await f.request('/session')).body.user;
  const cookie = 'nhs=' + f.auth.session(owner.id).token;
  const deps = { readCookie: () => cookie };
  const inspect = await integrationCheck(
    { component: 'text', target: f.url, cookieFile: 'synthetic' },
    deps,
  );
  assert.equal(inspect.summary.unverified, 1);
  assert.equal(calls, 0);
  const mock = await integrationCheck(
    {
      component: 'text',
      mode: 'mock',
      target: f.url,
      cookieFile: 'synthetic',
      model: 'runtime-text',
    },
    deps,
  );
  assert.equal(mock.results[0]!.status, 'passed');
  assert.equal(mock.results[0]!.simulated, true);
  assert.equal(calls, 0);
  const live = await integrationCheck(
    {
      component: 'text',
      mode: 'live',
      target: f.url,
      cookieFile: 'synthetic',
      model: 'runtime-text',
      allowCall: true,
    },
    deps,
  );
  assert.equal(calls, 1);
  assert.equal(live.results[0]!.status, 'passed');
  assert.equal(live.results[0]!.simulated, true);
  assert.equal(live.results[0]!.actualCallAttempted, false);
  assert.equal(live.results[0]!.externalAuthenticationVerified, false);
  assert.equal(live.results[0]!.externalDeliveryVerified, false);
  assert.doesNotMatch(JSON.stringify(live), /PRIVATE_RESPONSE_CANARY|nhs=/);
  const wrong = await integrationCheck(
    {
      component: 'image',
      mode: 'live',
      target: f.url,
      cookieFile: 'synthetic',
      model: 'runtime-text',
      allowCall: true,
    },
    deps,
  );
  assert.equal(wrong.results[0]!.status, 'unverified');
  assert.equal(calls, 1);
});
test('C183 missing consent and private prerequisites prevent actions, and HTTP failures expose no response body', async () => {
  let requests = 0;
  const deps = {
    transport: async () => {
      requests++;
      return new Response('PRIVATE_TOKEN_CANARY', { status: 403 });
    },
    readCookie: () => 'nhs=' + 'x'.repeat(32),
  };
  const missing = await integrationCheck(
    {
      component: 'voice',
      mode: 'live',
      target: 'http://127.0.0.1:1',
      model: 'runtime-stt',
      task: 'stt',
      cookieFile: 'synthetic',
      allowCall: true,
    },
    deps,
  );
  assert.deepEqual(missing.results[0]!.missing, ['--room', '--media']);
  assert.equal(requests, 0);
  const ig = await integrationCheck(
    { component: 'instagram', mode: 'live', target: 'http://127.0.0.1:1', cookieFile: 'synthetic' },
    deps,
  );
  assert.ok(ig.results[0]!.missing.includes('--allow-read'));
  assert.equal(requests, 0);
  const denied = await integrationCheck(
    { component: 'discord', target: 'http://127.0.0.1:1', cookieFile: 'synthetic' },
    deps,
  );
  assert.equal(denied.results[0]!.status, 'failed');
  assert.equal(denied.results[0]!.category, 'http_403');
  assert.doesNotMatch(JSON.stringify(denied), /PRIVATE_TOKEN_CANARY|nhs=/);
});
test('C183 an Instagram send flag without live mode is rejected before mock or external work', () => {
  const r = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/instagram-check.ts', '--send'],
    { encoding: 'utf8' },
  );
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--send requires --live/);
  assert.doesNotMatch(r.stdout, /passed/);
});

test('C183 each remaining component follows its independent diagnostic protocol and never promotes synthetic checks to live delivery', async () => {
  const cookie = 'nhs=' + 'x'.repeat(32),
    posted: Record<string, unknown>[] = [];
  const model = (id: string, provider: string, family: string, tasks: string[]) => ({
    entry: { id, provider, family, tasks },
    configured: true,
  });
  const transport: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path === '/ready') return Response.json({ ready: true });
    if (path === '/api/v1/admin/status')
      return Response.json({ platforms: { discord: { connection: 'connected' } } });
    if (path === '/api/v1/admin/models') return Response.json({ models: [] });
    if (path === '/api/v1/admin/models/diagnostics')
      return Response.json([
        model('image-test', 'openai', 'image', ['image']),
        model('voice-test', 'openai', 'speech', ['stt', 'tts']),
        model('local-test', 'ollama', 'text', ['text']),
      ]);
    if (path === '/api/v1/admin/instagram/diagnostics') {
      posted.push(JSON.parse(String(init?.body)));
      return Response.json({
        status: 'passed',
        simulated: true,
        actualReadAttempted: false,
        externalAuthenticationVerified: false,
        checks: { mockRoundTrip: 'passed' },
      });
    }
    if (path.endsWith('/test')) {
      posted.push(JSON.parse(String(init?.body)));
      return Response.json({
        success: true,
        simulated: true,
        actualCallAttempted: false,
        checks: { generatedBytes: 10, PRIVATE_SECRET: 'should-not-be-recorded' },
      });
    }
    throw Error('Unexpected request');
  };
  const deps = { transport, readCookie: () => cookie, simulated: true },
    base = { target: 'http://127.0.0.1:1', cookieFile: 'synthetic' };
  assert.equal(
    (await integrationCheck({ component: 'web', target: base.target }, deps)).results[0]!.status,
    'partial',
  );
  const discord = await integrationCheck({ component: 'discord', ...base }, deps);
  assert.equal(discord.results[0]!.status, 'unverified');
  assert.equal(discord.results[0]!.externalAuthenticationVerified, false);
  for (const [component, modelId, task] of [
    ['image', 'image-test', 'image'],
    ['voice', 'voice-test', 'stt'],
    ['local', 'local-test', 'text'],
  ] as const) {
    const result = await integrationCheck(
      {
        component,
        mode: 'mock',
        model: modelId,
        task,
        room: 'test-room',
        media: '11111111-1111-4111-8111-111111111111',
        ...base,
      },
      deps,
    );
    assert.equal(result.results[0]!.status, 'passed');
    assert.equal(result.results[0]!.actualCallAttempted, false);
    assert.equal(result.results[0]!.externalDeliveryVerified, false);
    assert.doesNotMatch(JSON.stringify(result), /should-not-be-recorded/);
    assert.equal(posted.at(-1)!.task, task);
  }
  const instagram = await integrationCheck({ component: 'instagram', mode: 'mock', ...base }, deps);
  assert.equal(instagram.results[0]!.status, 'passed');
  assert.deepEqual(posted.at(-1), { mode: 'mock', allowActualRead: false });
});
