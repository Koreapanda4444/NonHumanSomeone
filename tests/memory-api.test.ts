import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
test('C43 memory correction updates source metadata and deletion removes recall candidates', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const r = (await f.request('/rooms', 'POST', { name: 'memory' })).body;
  await f.request(`/rooms/${r.id}/messages`, 'POST', {
    clientRequestId: 'source',
    text: '게임 이름 A',
  });
  await f.engine.inbox.queue.drain();
  const source = f.engine.turns(String(r.id)).find((t) => t.role === 'user')!;
  const m = (
    await f.request('/memories', 'POST', {
      roomId: r.id,
      text: '게임 이름 A',
      sourceIds: [source.id],
      explicit: true,
    })
  ).body;
  const next = (
    await f.request(`/memories/${m.id}`, 'PATCH', { roomId: r.id, text: '게임 이름 B' })
  ).body;
  const sources = await f.request(`/memories/${next.id}/sources?roomId=${r.id}`);
  assert.match(JSON.stringify(sources.body), /게임 이름 B/);
  assert.doesNotMatch(JSON.stringify(sources.body), /게임 이름 A/);
  await f.request(`/memories/${next.id}?roomId=${r.id}`, 'DELETE');
  assert.equal(((await f.request(`/memories?roomId=${r.id}`)).body as any).length, 0);
});
