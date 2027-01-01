import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../apps/server/src/app.js';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { TaskRouter } from '../packages/providers/src/task-router.js';
test('C166a operations shows the effective provider and survives a disabled selected route with zero model calls', async (t) => {
  const store = new SqliteRepository();
  let calls = 0;
  const router = new TaskRouter(
      store,
      {
        name: 'mock',
        modelId: 'initial',
        generate: async () => {
          calls++;
          return { text: '완료.', tokens: 1 };
        },
      },
      (entry) => ({
        name: entry.provider,
        modelId: entry.modelId,
        generate: async () => {
          calls++;
          return { text: '완료.', tokens: 1 };
        },
      }),
    ),
    engine = new Engine(store, router),
    { app, auth } = createApp({ store, engine, setupToken: 'synthetic' }),
    user = auth.createUser('operator', 'synthetic-passphrase', 'owner'),
    cookie = 'nhs=' + auth.session(user.id).token,
    server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1';
  t.after(async () => {
    await engine.shutdown();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    store.close();
  });
  const request = async (path: string, method = 'GET', body?: unknown) => {
    const r = await fetch(url + path, {
      method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-NHS-Request': '1' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: r.status, body: await r.json() };
  };
  let status = await request('/admin/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.provider, 'mock');
  assert.equal(status.body.model, 'initial');
  assert.equal(status.body.modelRouteAvailable, true);
  const entry = {
    id: 'alternate',
    provider: 'gemini',
    modelId: 'synthetic-selected',
    family: 'text',
    tasks: ['text'],
    enabled: true,
  };
  assert.equal((await request('/admin/models/alternate', 'PUT', entry)).status, 200);
  assert.equal(
    (
      await request('/admin/models/routes', 'PUT', {
        text: 'alternate',
        classification: 'inherit',
        summary: 'local',
        extraction: 'local',
      })
    ).status,
    200,
  );
  status = await request('/admin/status');
  assert.equal(status.body.provider, 'gemini');
  assert.equal(status.body.model, 'synthetic-selected');
  assert.equal(
    (await request('/admin/models/alternate', 'PUT', { ...entry, enabled: false })).status,
    200,
  );
  status = await request('/admin/status');
  assert.equal(status.status, 200);
  assert.equal(status.body.modelRouteAvailable, false);
  assert.equal(status.body.provider, 'unavailable');
  assert.equal((await request('/admin/models')).status, 200);
  assert.equal(calls, 0);
});
