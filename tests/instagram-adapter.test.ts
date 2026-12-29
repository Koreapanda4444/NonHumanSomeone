import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
test('C47 receiving accounts with the same sender stay distinct; retries and echoes produce no duplicate replies', async () => {
  const s = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(s, provider, { now: () => 1000 });
  const webhook = new InstagramWebhook(
    s,
    'synthetic',
    'verify',
    new Set(['a', 'b']),
    () => true,
    () => 1000,
  );
  const sent: string[] = [];
  const clients = new Map(
    ['a', 'b'].map((account) => [
      account,
      new InstagramClient(account, 'synthetic-' + account, 'v99.0', async (url, init) => {
        assert.match(String(url), new RegExp('/' + account + '/messages$'));
        assert.equal(
          new Headers(init?.headers).get('Authorization'),
          'Bearer synthetic-' + account,
        );
        sent.push(account);
        return Response.json({ message_id: 'remote-' + account });
      }),
    ]),
  );
  const adapter = new InstagramAdapter(engine, webhook, clients);
  const raw = Buffer.from(
    JSON.stringify({
      object: 'instagram',
      entry: ['a', 'b'].map((id) => ({
        id,
        messaging: [
          {
            sender: { id: 'same-sender' },
            recipient: { id },
            timestamp: 900,
            message: { mid: 'same-message', text: 'hello' },
          },
          {
            sender: { id },
            recipient: { id: 'same-sender' },
            timestamp: 950,
            message: { mid: 'echo', text: 'outbound', is_echo: true },
          },
        ],
      })),
    }),
  );
  webhook.accept(raw);
  webhook.accept(raw);
  await adapter.drain();
  await adapter.drain();
  assert.equal(provider.calls, 2);
  assert.deepEqual(sent, ['a', 'b']);
  assert.equal(s.list('rooms').length, 2);
  s.close();
});
