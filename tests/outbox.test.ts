import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Outbox, type OutboxRecord } from '../packages/core/src/outbox.js';
test('C09 interrupted delivery becomes unknown and is never sent automatically', async () => {
  const s = new SqliteRepository();
  let o = new Outbox(s);
  o.enqueue(
    {
      actionId: 'a',
      sourceEventId: 'e',
      destination: { platform: 'web', accountId: 'a', roomId: 'r' },
      kind: 'text',
      payloadRef: 't',
      policyVersion: 1,
    },
    'hello',
  );
  const r = s.get<OutboxRecord>('outbox', 'a')!;
  s.put('outbox', { ...r, status: 'sending' });
  o = new Outbox(s);
  let calls = 0;
  assert.equal(
    (
      await o.dispatch('a', async () => {
        calls++;
      })
    ).status,
    'unknown',
  );
  assert.equal(calls, 0);
  s.close();
});
test('C09 network ambiguity and permission revocation are distinct', async () => {
  const s = new SqliteRepository();
  const o = new Outbox(s);
  for (const id of ['x', 'y'])
    o.enqueue(
      {
        actionId: id,
        sourceEventId: id,
        destination: { platform: 'web', accountId: 'a', roomId: 'r' },
        kind: 'text',
        payloadRef: id,
        policyVersion: 1,
      },
      'hi',
    );
  assert.equal(
    (
      await o.dispatch('x', async () => {
        throw Error('timeout');
      })
    ).status,
    'unknown',
  );
  assert.equal(
    (
      await o.dispatch(
        'y',
        async () => {
          throw Error('must not call');
        },
        () => false,
      )
    ).status,
    'cancelled',
  );
  s.close();
});
