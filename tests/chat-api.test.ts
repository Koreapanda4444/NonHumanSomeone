import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C41 regeneration remains a distinct version and progress replay withholds unchecked content', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const r = (await f.request('/rooms', 'POST', { name: 'chat' })).body;
  await f.request(`/rooms/${r.id}/messages`, 'POST', { clientRequestId: 'e', text: 'first' });
  await f.engine.inbox.queue.drain();
  const original = f.engine.turns(String(r.id)).find((t) => t.role === 'assistant')!;
  await f.request(`/turns/${encodeURIComponent(original.id)}/regenerate`, 'POST', {
    clientRequestId: 'regenerate',
  });
  await f.engine.inbox.queue.drain();
  const latest = f.engine.turns(String(r.id)).at(-1)!;
  assert.equal(latest.regeneratedFrom, original.id);
  assert.notEqual(latest.id, original.id);
  assert.equal(f.engine.turns(String(r.id)).length, 4);
  const progress = f.engine.progress.since(String(r.id), 0);
  assert.ok(progress.length >= 6);
  assert.doesNotMatch(JSON.stringify(progress), /first|input|system/);
  const last = progress[2]!.sequence;
  assert.ok(f.engine.progress.since(String(r.id), last).every((p) => p.sequence > last));
});
