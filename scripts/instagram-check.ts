import { acquireDataLock } from '../apps/server/src/data-lock.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import {
  InstagramWebhook,
  type InstagramReceipt,
} from '../packages/adapters/src/instagram/webhook.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { Outbox } from '../packages/core/src/outbox.js';
const live = process.argv.includes('--live'),
  send = process.argv.includes('--send');
let result: Record<string, unknown>;
if (!live) {
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider, { now: () => 1000 });
  const webhook = new InstagramWebhook(
    store,
    'synthetic-secret',
    'synthetic-verify',
    new Set(['test-account']),
    () => true,
    () => 1000,
  );
  let sends = 0;
  const client = new InstagramClient('test-account', 'synthetic-token', 'v99.0', async () => {
    sends++;
    return Response.json({ message_id: 'synthetic-reply' });
  });
  const adapter = new InstagramAdapter(engine, webhook, new Map([['test-account', client]]));
  const input = Buffer.from(
    JSON.stringify({
      object: 'instagram',
      entry: [
        {
          id: 'test-account',
          messaging: [
            {
              sender: { id: 'test-user' },
              recipient: { id: 'test-account' },
              timestamp: 900,
              message: { mid: 'synthetic-message', text: '테스트' },
            },
          ],
        },
      ],
    }),
  );
  webhook.accept(input);
  webhook.accept(input);
  await adapter.drain();
  if (sends !== 1 || provider.calls !== 1) throw Error('Mock round trip failed');
  result = {
    mode: 'mock',
    status: 'passed',
    received: 1,
    generated: provider.calls,
    sent: sends,
    liveAccountPermissions: 'unverified',
    liveRoundTrip: 'unverified',
  };
  store.close();
} else {
  if (process.env.INSTAGRAM_LIVE_TEST !== 'true')
    throw Error('Explicit INSTAGRAM_LIVE_TEST=true required');
  const account = process.env.INSTAGRAM_ACCOUNT_ID,
    token = process.env.META_ACCESS_TOKEN,
    version = process.env.META_GRAPH_VERSION;
  if (!account || !token || !version || !/^v\d+\.\d+$/.test(version))
    throw Error('Account token and explicit Graph version required');
  const response = await fetch(
    `https://graph.instagram.com/${version}/${encodeURIComponent(account)}?fields=id`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    },
  );
  if (!response.ok) throw Error('Account read failed; inspect permissions in the Meta dashboard');
  const info = (await response.json()) as { id?: string };
  if (info.id !== account) throw Error('Configured and authenticated account do not match');
  result = {
    mode: 'live',
    accountRead: 'passed',
    messagingPermission: 'unverified',
    roundTrip: 'unverified',
  };
  if (send) {
    const inboundId = process.argv.find((a) => a.startsWith('--inbound='))?.slice(10);
    const recipient = process.env.INSTAGRAM_TEST_RECIPIENT;
    if (!recipient || !inboundId)
      throw Error('Designated test recipient and --inbound=MESSAGE_ID required');
    const release = await acquireDataLock(process.env.DATA_DIR ?? '.data');
    const store = new SqliteRepository(join(process.env.DATA_DIR ?? '.data', 'nhs.sqlite'));
    try {
      const receipt = store
        .list<InstagramReceipt>('inbox')
        .find(
          (r) =>
            r.id.startsWith('instagram-webhook:') &&
            r.event.accountId === account &&
            r.event.eventId === inboundId &&
            r.event.senderId === recipient,
        );
      if (!receipt || Date.now() - receipt.event.occurredAt >= 86400000)
        throw Error('Fresh matching inbound webhook required');
      const client = new InstagramClient(account, token, version),
        outbox = new Outbox(store, false),
        id = 'instagram-live-check:' + account + ':' + inboundId;
      outbox.enqueue(
        {
          actionId: id,
          sourceEventId: inboundId,
          destination: { platform: 'instagram', accountId: account, roomId: recipient },
          kind: 'text',
          payloadRef: 'operator-live-check',
          policyVersion: 1,
        },
        'NHS 연결 확인 메시지입니다.',
      );
      const delivery = await outbox.dispatch(id, (r) =>
        client.sendText(recipient, r.text, receipt.event.occurredAt, Date.now()),
      );
      result = {
        ...result,
        roundTrip: delivery.status === 'sent' ? 'passed' : delivery.status,
        remoteId: delivery.remoteId,
      };
    } finally {
      store.close();
      await release();
    }
  }
}
result = { ...result, at: new Date().toISOString(), checkId: randomUUID() };
if (process.argv.includes('--record')) {
  const directory = join(process.env.DATA_DIR ?? '.data', 'checks');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  writeFileSync(join(directory, 'instagram.json'), JSON.stringify(result, null, 2) + '\n', {
    mode: 0o600,
  });
}
console.log(JSON.stringify(result, null, 2));
