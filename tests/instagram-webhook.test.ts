import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
test('C46 signatures are mandatory and valid events persist once before processing', () => {
  const s = new SqliteRepository(),
    w = new InstagramWebhook(
      s,
      'synthetic-secret',
      'synthetic-verify',
      new Set(['account']),
      () => true,
      () => 1000,
    );
  const raw = Buffer.from(
    JSON.stringify({
      object: 'instagram',
      entry: [
        {
          id: 'account',
          messaging: [
            {
              sender: { id: 'sender' },
              recipient: { id: 'account' },
              timestamp: 900,
              message: { mid: 'message', text: 'hello' },
            },
          ],
        },
      ],
    }),
  );
  const signature = 'sha256=' + createHmac('sha256', 'synthetic-secret').update(raw).digest('hex');
  assert.equal(w.signature(raw, undefined), false);
  assert.equal(w.signature(Buffer.concat([raw, Buffer.from(' ')]), signature), false);
  assert.ok(w.signature(raw, signature));
  assert.ok(w.verifyTokenMatches('synthetic-verify'));
  assert.equal(w.accept(raw).length, 1);
  assert.equal(w.accept(raw).length, 0);
  assert.equal(w.pending().length, 1);
  assert.equal(s.list('turns').length, 0);
  assert.throws(() => w.accept(Buffer.from('{"object":"page","entry":[]}')));
  s.close();
});
