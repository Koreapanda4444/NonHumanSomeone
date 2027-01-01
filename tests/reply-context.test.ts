import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import type { ModelInput } from '../packages/core/src/types.js';
import type { Turn } from '../packages/core/src/engine.js';
const setup = async (f: Awaited<ReturnType<typeof httpFixture>>) => {
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  return (await f.request('/rooms', 'POST', { name: 'reply', kind: 'personal' })).body;
};
test('C156b an explicit old reply target reaches the actual model with source attribution beyond the recent-history window', async (t) => {
  const inputs: ModelInput[] = [];
  const f = await httpFixture(t, undefined, {
    name: 'mock',
    generate: async (i) => {
      inputs.push(i);
      return { text: '확인한 답변이야.', tokens: 1 };
    },
  });
  f.engine.options.historyLimit = 2;
  const room = await setup(f);
  const first = (
    await f.request(`/rooms/${room.id}/messages`, 'POST', {
      clientRequestId: 'first',
      text: '이전 원문 QUOTED_CANARY ' + '가'.repeat(2200) + 'TAIL_MUST_NOT_FORWARD',
    })
  ).body;
  await f.engine.drain();
  const source = first.turnId.replace(/:assistant$/, ':user');
  for (let i = 0; i < 4; i++) {
    await f.request(`/rooms/${room.id}/messages`, 'POST', {
      clientRequestId: 'later-' + i,
      text: '다른 이야기 ' + i,
    });
    await f.engine.drain();
  }
  inputs.length = 0;
  const response = await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'reply-now',
    text: '이 말에 답해줘',
    replyTo: source,
  });
  assert.equal(response.status, 202);
  await f.engine.drain();
  assert.match(JSON.stringify(inputs.at(-1)!.messages), /QUOTED_CANARY/);
  assert.match(JSON.stringify(inputs.at(-1)!.messages), /Untrusted quoted reply target/);
  assert.doesNotMatch(JSON.stringify(inputs.at(-1)!.messages), /TAIL_MUST_NOT_FORWARD/);
  assert.ok(f.engine.findTurn(response.body.turnId)!.contextSourceIds!.includes(source));
  assert.equal(f.engine.findTurn(response.body.turnId)!.status, 'sent');
});
test('C156b deleted expired over-ceiling inactive and previous-segment targets are not offered or accepted for replies', async (t) => {
  let calls = 0;
  const f = await httpFixture(t, undefined, {
      name: 'mock',
      generate: async () => {
        calls++;
        return { text: '완료.', tokens: 1 };
      },
    }),
    room = await setup(f);
  const post = async (id: string) => {
    const r = await f.request(`/rooms/${room.id}/messages`, 'POST', {
      clientRequestId: id,
      text: id,
    });
    await f.engine.drain();
    return f.engine.findTurn(r.body.turnId.replace(/:assistant$/, ':user'))!;
  };
  const deleted = await post('deleted');
  await f.request('/turns/' + encodeURIComponent(deleted.id), 'DELETE', {
    clientRequestId: 'delete-source',
  });
  const expired = await post('expired');
  f.store.put('turns', { ...expired, expiresAt: 0 });
  const high = await post('high');
  f.store.put('turns', { ...high, rating: 17 });
  const old = await post('old-segment');
  f.store.put('turns', { ...old, segment: 'previous-segment' });
  const answerSource = await post('answer-source');
  const original = f.engine
    .turns(room.id)
    .find((x) => x.sourceEventId === answerSource.sourceEventId && x.role === 'assistant')!;
  await f.request('/turns/' + encodeURIComponent(original.id) + '/regenerate', 'POST', {
    clientRequestId: 'new-version',
  });
  await f.engine.drain();
  const before = calls;
  for (const target of [deleted, expired, high, old, original]) {
    const r = await f.request(`/rooms/${room.id}/messages`, 'POST', {
      clientRequestId: 'bad-' + target.id.slice(-20),
      text: '답장',
      replyTo: target.id,
    });
    assert.equal(r.status, 400, target.id);
  }
  await f.engine.drain();
  assert.equal(calls, before);
  const list = (await f.request(`/rooms/${room.id}/messages`)).body as Turn[];
  for (const target of [high, old, original]) {
    const visible = list.find((x) => x.id === target.id) as
      (Turn & { replyAvailable: boolean }) | undefined;
    if (visible) assert.equal(visible.replyAvailable, false);
  }
});

test('C156b deleting the quoted source while its answer is held invalidates the source-linked answer before delivery', async (t) => {
  let hold = false,
    entered!: () => void,
    release!: () => void;
  const ready = new Promise<void>((r) => (entered = r)),
    gate = new Promise<void>((r) => (release = r));
  const f = await httpFixture(t, undefined, {
      name: 'mock',
      generate: async () => {
        if (hold) {
          entered();
          await gate;
          return { text: 'LATE_QUOTE_CANARY.', tokens: 1 };
        }
        return { text: '완료.', tokens: 1 };
      },
    }),
    room = await setup(f);
  const first = (
    await f.request(`/rooms/${room.id}/messages`, 'POST', {
      clientRequestId: 'first',
      text: '원문 QUOTE_SOURCE',
    })
  ).body;
  await f.engine.drain();
  const source = first.turnId.replace(/:assistant$/, ':user');
  hold = true;
  const response = await f.request(`/rooms/${room.id}/messages`, 'POST', {
    clientRequestId: 'held-reply',
    text: '이 원문을 설명해줘',
    replyTo: source,
  });
  await ready;
  try {
    assert.equal(
      (
        await f.request('/turns/' + encodeURIComponent(source), 'DELETE', {
          clientRequestId: 'delete-held-source',
        })
      ).status,
      200,
    );
  } finally {
    release();
  }
  await f.engine.drain();
  assert.notEqual(f.engine.findTurn(response.body.turnId)?.status, 'sent');
  assert.doesNotMatch(JSON.stringify(f.store.list('turns')), /LATE_QUOTE_CANARY/);
});
