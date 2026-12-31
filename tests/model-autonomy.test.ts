import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { incomingSchema, eventKey } from '../packages/core/src/types.js';
import { participationContext } from '../packages/core/src/autonomy.js';
import { ModelAssistedAutonomy } from '../packages/core/src/model-autonomy.js';
import { scoreParticipation } from '../packages/core/src/local-autonomy.js';
import { heesu } from '../characters/heesu.js';
import { GovernedProvider } from '../packages/providers/src/governance.js';
import { ParticipationModes } from '../packages/core/src/participation-modes.js';
test('C82 model assistance is bounded, ambiguous-only, strict and independent of direct requests', async () => {
  const store = new SqliteRepository();
  let calls = 0,
    mode = 'valid';
  const provider = new GovernedProvider(
    {
      name: 'classifier-spy',
      generate: async (input) => {
        calls++;
        if (input.purpose !== 'classification') return { text: '직접 응답.', tokens: 1 };
        assert.equal(input.maxTokens, 80);
        if (mode === 'timeout')
          return new Promise((_, reject) =>
            input.signal?.addEventListener('abort', () => reject(Error('abort')), { once: true }),
          );
        return {
          text:
            mode === 'valid'
              ? '{"behavior":"SHORT_REPLY"}'
              : '{"behavior":"REPLY","settings":"bad"}',
          tokens: 1,
        };
      },
    },
    store,
  );
  const engine = new Engine(store, provider, { now: () => 1000 });
  const event = incomingSchema.parse({
    platform: 'discord',
    accountId: 'bot',
    roomId: 'g:c',
    guildId: 'g',
    senderId: 'u',
    eventId: 'seed',
    occurredAt: 1000,
    direct: false,
    text: '게임 이야기',
  });
  const room = engine.roomFor(event),
    character = { ...heesu, traits: { ...heesu.traits, initiative: 0 } };
  const input = {
    event,
    room,
    character,
    now: 1000,
    context: participationContext(store, event, room, character, 1000, 0),
  };
  input.context.humanMessagesPerMinute = 5;
  store.put('inbox', { id: eventKey(event), event, sequence: 1, status: 'processing' });
  assert.equal(scoreParticipation(input).ambiguous, true);
  const classifier = new ModelAssistedAutonomy(store, provider, engine.clock);
  const config = (hourlyCalls = 10) =>
    store.put('settings', {
      id: 'autonomy-classifier',
      value: { enabled: true, hourlyCalls, timeoutMs: 20 },
    });
  try {
    assert.equal((await classifier.evaluate(input)).action, 'ignore');
    assert.equal(calls, 0);
    config();
    assert.equal((await classifier.evaluate(input)).behavior, 'SHORT_REPLY');
    assert.equal(calls, 1);
    config(1);
    assert.equal((await classifier.evaluate(input)).action, 'ignore');
    assert.equal(calls, 1);
    config();
    mode = 'bad';
    assert.equal((await classifier.evaluate(input)).action, 'ignore');
    assert.equal(calls, 2);
    mode = 'timeout';
    assert.equal((await classifier.evaluate(input)).action, 'ignore');
    assert.equal(calls, 3);
    await classifier.evaluate({
      ...input,
      event: { ...event, text: '희수야' },
      context: participationContext(store, { ...event, text: '희수야' }, room, character, 1000, 0),
    });
    assert.equal(calls, 3);
    new ParticipationModes(store).setRoom(room, 'AUTO');
    assert.equal(
      (await engine.receive({ ...event, eventId: 'direct', mentioned: true }))?.status,
      'sent',
    );
    assert.equal(calls, 4);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
