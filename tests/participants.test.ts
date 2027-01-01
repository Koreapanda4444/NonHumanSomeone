import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { incomingSchema, type ModelInput } from '../packages/core/src/types.js';
test('C114 three speakers including same-name accounts retain separate source reply and mention relationships', async () => {
  const store = new SqliteRepository(),
    seen: ModelInput[] = [];
  const engine = new Engine(store, {
    name: 'spy',
    generate: async (i) => {
      seen.push(i);
      return { text: '확인했어.', tokens: 1 };
    },
  });
  const e = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    senderId: 'a',
    guildId: 'g',
    roomId: 'g:c',
    eventId: 'one',
    occurredAt: Date.now(),
    direct: false,
    mentioned: true,
    text: 'A의 이야기',
  });
  try {
    store.put('users', { id: 'a', name: '동명이인' });
    store.put('users', { id: 'b', name: '동명이인' });
    await engine.receive(e);
    await engine.receive({
      ...e,
      senderId: 'b',
      eventId: 'two',
      text: 'B의 이야기',
      replyAuthorId: 'a',
      replyTo: 'native-a',
    });
    await engine.receive({
      ...e,
      senderId: 'c',
      eventId: 'three',
      text: 'C의 질문',
      mentionTargets: ['a', 'b', 'bot'],
      replyAuthorId: 'b',
      replyTo: 'native-b',
    });
    const context = JSON.parse(
      seen.at(-1)!.system.match(/Untrusted participant references .*?: (.*)\n/)![1]!,
    );
    assert.equal(context.current.speakerId, JSON.stringify(['discord', 'bot', 'c']));
    assert.equal(context.current.replyTarget.id, JSON.stringify(['discord', 'bot', 'b']));
    assert.equal(context.current.mentioned.length, 3);
    assert.deepEqual(
      new Set(
        context.history
          .filter((r: { role: string }) => r.role === 'user')
          .map((r: { speakerId: string }) => r.speakerId),
      ),
      new Set([JSON.stringify(['discord', 'bot', 'a']), JSON.stringify(['discord', 'bot', 'b'])]),
    );
    assert.equal(JSON.stringify(context).includes('동명이인'), false);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
