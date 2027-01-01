import test from 'node:test';
import assert from 'node:assert/strict';
import { historyPage } from '../packages/core/src/message-history.js';
import type { Turn } from '../packages/core/src/engine.js';
import { httpFixture } from './http-helper.js';
const turns = Array.from(
  { length: 125 },
  (_, i) =>
    ({
      id: 't' + i,
      roomId: 'r',
      sequence: i,
      role: 'user',
      senderId: 'a',
      text: 'message' + i,
      at: 1000 + i,
      expiresAt: 5000,
      rating: 0,
      status: 'sent',
      sourceEventId: 'e' + i,
    }) as Turn,
);
test('C156 history cursors preserve order at equal timestamps and exclude removed/expired/above-ceiling rows', () => {
  const initial = historyPage(turns, { limit: 51 }, 2000, 0);
  assert.equal(initial[0]!.sequence, 74);
  const older = historyPage(turns, { before: 75, limit: 51 }, 2000, 0);
  assert.equal(older.at(-1)!.sequence, 74);
  assert.equal(historyPage(turns, { from: 75 }, 2000, 0).length, 50);
  assert.equal(
    historyPage(
      [
        { ...turns[0]!, deleted: true },
        { ...turns[1]!, rating: 15 },
        { ...turns[2]!, expiresAt: 1999 },
      ],
      {},
      2000,
      0,
    ).length,
    0,
  );
  assert.throws(() => historyPage(turns, { before: 1, from: 1 }, 2000, 0));
  assert.throws(() => historyPage(turns, { limit: 201 }, 2000, 0));
});
test('C156 paged API and quotes require current membership and hide deleted original text', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const r = (await f.request('/rooms', 'POST', { name: 'history' })).body;
  for (const row of turns)
    f.store.put('turns', { ...row, roomId: r.id, expiresAt: Date.now() + 60000 });
  f.store.put('turns', {
    ...turns[124]!,
    roomId: r.id,
    replyTo: 't0',
    expiresAt: Date.now() + 60000,
  });
  let rows = (await f.request('/rooms/' + r.id + '/messages?limit=10')).body as any;
  assert.equal(rows.length, 10);
  assert.equal(rows[9].quote, 'message0');
  f.store.put('turns', { ...turns[0]!, roomId: r.id, deleted: true });
  rows = (await f.request('/rooms/' + r.id + '/messages?limit=10')).body;
  assert.equal(rows[9].quote, undefined);
  const u = f.auth.createUser('other', 'synthetic-passphrase', 'member');
  assert.equal(
    (
      await f.request(
        '/rooms/' + r.id + '/messages?limit=10',
        'GET',
        undefined,
        'nhs=' + f.auth.session(u.id).token,
      )
    ).status,
    404,
  );
});
