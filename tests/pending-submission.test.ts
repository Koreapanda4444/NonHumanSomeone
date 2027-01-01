import test from 'node:test';
import assert from 'node:assert/strict';
import { PendingSubmission } from '../apps/web/src/pending-submission.js';
test('C156a transport retries reuse identity, confirmed repeated sentences are new requests and late acknowledgements cannot clear a newer draft', () => {
  let number = 0;
  const pending = new PendingSubmission(() => String(++number)),
    body = { text: '같은 문장', attachments: [], replyTo: 'source' };
  const original = pending.begin(body);
  assert.equal(pending.begin({ ...body }), original);
  pending.acknowledge(original);
  const fresh = pending.begin(body);
  assert.notEqual(fresh, original);
  const changed = pending.begin({ ...body, text: '편집한 다음 요청' });
  assert.notEqual(changed, fresh);
  pending.acknowledge(fresh);
  assert.equal(pending.begin({ ...body, text: '편집한 다음 요청' }), changed);
  assert.notEqual(
    pending.begin({ ...body, attachments: [{ id: 'new-file', mime: 'text/plain' }] }),
    changed,
  );
});
