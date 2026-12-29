import type { TestContext } from 'node:test';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { createApp } from '../apps/server/src/app.js';
import type { AddressInfo } from 'node:net';
export async function httpFixture(
  t: TestContext,
  configure?: (
    store: SqliteRepository,
    engine: Engine,
  ) => Partial<import('../apps/server/src/app.js').AppDependencies>,
  provider: import('../packages/core/src/types.js').TextProvider = new MockProvider(),
) {
  const store = new SqliteRepository();
  const engine = new Engine(store, provider);
  const { app, auth } = createApp({
    store,
    engine,
    setupToken: 'synthetic-setup',
    ...configure?.(store, engine),
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    store.close();
  });
  let cookie = '';
  async function request(path: string, method = 'GET', body?: unknown, overrideCookie?: string) {
    const r = await fetch(url + '/api/v1' + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-NHS-Request': '1',
        Cookie: overrideCookie ?? cookie,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie')!.split(';')[0]!;
    return { status: r.status, body: (await r.json()) as Record<string, any> };
  }
  return { store, engine, auth, request, url };
}
