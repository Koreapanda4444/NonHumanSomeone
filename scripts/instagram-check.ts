import { InstagramDiagnostics } from '../apps/server/src/instagram-diagnostics.js';
import { acquireDataLock } from '../apps/server/src/data-lock.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SqliteRepository } from '../packages/storage/src/index.js';
import type { InstagramReceipt } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
import { Outbox } from '../packages/core/src/outbox.js';
const live = process.argv.includes('--live'),
  send = process.argv.includes('--send');
if (send && !live) throw Error('--send requires --live and its explicit test-recipient conditions');
let result: Record<string, unknown>;
if (!live) {
  result = { ...(await new InstagramDiagnostics().run('mock')) };
} else {
  if (process.env.INSTAGRAM_LIVE_TEST !== 'true')
    throw Error('Explicit INSTAGRAM_LIVE_TEST=true required');
  const account = process.env.INSTAGRAM_ACCOUNT_ID,
    token = process.env.META_ACCESS_TOKEN,
    version = process.env.META_GRAPH_VERSION;
  if (!account || !token || !version || !/^v\d+\.\d+$/.test(version))
    throw Error('Account token and explicit Graph version required');
  const diagnostic = await new InstagramDiagnostics().run('account', true);
  result = {
    ...diagnostic,
    mode: 'live',
    accountRead: diagnostic.checks.accountIdentity,
    messagingPermission: diagnostic.liveAccountPermissions,
    roundTrip: 'unverified',
  };
  if (diagnostic.checks.accountIdentity !== 'passed')
    throw Error('Account read failed; inspect permissions in the Meta dashboard');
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
