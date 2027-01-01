/** Isolated browser fixture: real NHS HTTP/Engine, synthetic Instagram transport, no external I/O. */
import { writeFileSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { SqliteRepository } from '../../packages/storage/src/index.js';
import { Engine } from '../../packages/core/src/engine.js';
import { MockProvider } from '../../packages/providers/src/mock.js';
import { InstagramWebhook } from '../../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../../packages/adapters/src/instagram/client.js';
import { InstagramAdapter } from '../../packages/adapters/src/instagram/adapter.js';
import { InstagramDiagnostics } from '../../apps/server/src/instagram-diagnostics.js';
import { createApp } from '../../apps/server/src/app.js';
if (!process.env.DATA_DIR || !process.env.PORT || process.env.HOST !== '127.0.0.1')
  throw Error('Isolated loopback fixture configuration required');
const data = process.env.DATA_DIR;
if (dirname(resolve(data)) !== tmpdir() || !basename(data).startsWith('nhs-browser-fault-'))
  throw Error('Only a fresh browser scratch directory is allowed');
const store = new SqliteRepository(join(data, 'nhs.sqlite')),
  engine = new Engine(store, new MockProvider()),
  webhook = new InstagramWebhook(
    store,
    'synthetic-browser-secret',
    'synthetic-browser-verify',
    new Set(['synthetic-a', 'synthetic-b']),
  );
const clients = new Map(
    ['synthetic-a', 'synthetic-b'].map((id) => [
      id,
      new InstagramClient(id, 'synthetic-token', 'v99.0', async () =>
        Response.json({ message_id: 'synthetic-ack' }),
      ),
    ]),
  ),
  adapter = new InstagramAdapter(engine, webhook, clients);
writeFileSync(join(data, 'bootstrap-code'), 'synthetic-browser-setup', { mode: 0o600 });
const { app } = createApp({
  store,
  engine,
  instagram: webhook,
  setupToken: 'synthetic-browser-setup',
  origin: process.env.WEB_ORIGIN,
  instagramDiagnostics: new InstagramDiagnostics(
    () => ({}),
    async () => {
      throw Error('External requests disabled in fixture');
    },
    true,
  ),
});
const server = app.listen(Number(process.env.PORT), '127.0.0.1');
let job: Promise<void> | undefined;
const timer = setInterval(() => {
  if (job) return;
  job = adapter.drain().finally(() => {
    job = undefined;
  });
}, 20);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  clearInterval(timer);
  server.closeAllConnections();
  server.close();
  await engine.shutdown();
  await job;
  store.close();
}
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
