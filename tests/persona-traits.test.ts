import test from 'node:test';
import assert from 'node:assert/strict';
import { CharacterCatalog, characterSchema } from '../packages/core/src/characters.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { heesu } from '../characters/heesu.js';
test('C86 twelve bounded axes read six-axis definitions with neutral defaults without overwriting revisions', () => {
  const store = new SqliteRepository(),
    catalog = new CharacterCatalog(store);
  const {
    honesty: _,
    shyness: __,
    volatility: ___,
    confidence: ____,
    sociability: _____,
    seriousness: ______,
    ...oldTraits
  } = heesu.traits;
  const old = { ...heesu, traits: oldTraits };
  try {
    store.put('characters', { ...old, revision: 1, active: true });
    store.put('character_revisions', {
      ...old,
      id: 'heesu:1',
      characterId: 'heesu',
      revision: 1,
      active: true,
    });
    assert.equal(Object.keys(catalog.get('heesu').traits).length, 12);
    for (const axis of [
      'honesty',
      'shyness',
      'volatility',
      'confidence',
      'sociability',
      'seriousness',
    ] as const)
      assert.equal(catalog.revision('heesu', 1).traits[axis], 50);
    assert.equal(
      Object.keys(store.get<{ id: string; traits: object }>('characters', 'heesu')!.traits).length,
      6,
    );
    for (const axis of Object.keys(heesu.traits))
      for (const value of [-1, 101, 1.5])
        assert.equal(
          characterSchema.safeParse({ ...heesu, traits: { ...heesu.traits, [axis]: value } })
            .success,
          false,
        );
    assert.deepEqual(
      catalog.publish('heesu', { ...heesu, traits: { ...heesu.traits, honesty: 90 } }).traits
        .honesty,
      90,
    );
  } finally {
    store.close();
  }
});
test('C87 profile fields are versioned and aliases do not summon a bot', async () => {
  const { Engine } = await import('../packages/core/src/engine.js');
  const { MockProvider } = await import('../packages/providers/src/mock.js');
  const { incomingSchema } = await import('../packages/core/src/types.js');
  const { ParticipationModes } = await import('../packages/core/src/participation-modes.js');
  const store = new SqliteRepository(),
    provider = new MockProvider(),
    engine = new Engine(store, provider),
    catalog = new CharacterCatalog(store);
  try {
    const changed = catalog.publish('heesu', {
      ...heesu,
      aliases: ['다른희수'],
      fictionalBirthday: '02-29',
      hobbies: ['합성취미'],
      likes: ['산책'],
      dislikes: ['소음'],
      values: ['정직'],
    });
    assert.deepEqual(catalog.revision('heesu', changed.revision).hobbies, ['합성취미']);
    assert.deepEqual(catalog.revision('heesu', 1).aliases, heesu.aliases);
    assert.equal(
      characterSchema.safeParse({ ...heesu, fictionalBirthday: '02-30' }).success,
      false,
    );
    assert.equal(
      characterSchema.safeParse({ ...heesu, fictionalBirthday: '99-99' }).success,
      false,
    );
    const event = incomingSchema.parse({
        platform: 'discord',
        accountId: 'bot',
        senderId: 'u',
        guildId: 'g',
        roomId: 'g:c',
        eventId: 'alias',
        occurredAt: Date.now(),
        direct: false,
        text: '다른희수야',
      }),
      room = engine.roomFor(event);
    catalog.bind(room.id, 'heesu', changed.revision);
    new ParticipationModes(store).setRoom(store.get('rooms', room.id)!, 'AUTO');
    await engine.receive(event);
    assert.equal(provider.calls, 0);
  } finally {
    await engine.shutdown();
    store.close();
  }
});
test('C88 structured language preferences reach prompts and locally disable emoji-only reactions', async () => {
  const { instructions } = await import('../packages/core/src/style.js');
  const { LocalAutonomy } = await import('../packages/core/src/local-autonomy.js');
  const c = {
    ...heesu,
    language: {
      expressions: ['그러게'],
      avoid: ['금칙어'],
      replyHabits: ['avoid_questions' as const],
    },
    style: { ...heesu.style, emoji: 0 },
  };
  assert.match(instructions(c), /금칙어/);
  assert.match(instructions(c), /Expressions are optional/);
  const store = new SqliteRepository();
  const { Engine } = await import('../packages/core/src/engine.js');
  const { MockProvider } = await import('../packages/providers/src/mock.js');
  const { incomingSchema } = await import('../packages/core/src/types.js');
  const { participationContext } = await import('../packages/core/src/autonomy.js');
  const engine = new Engine(store, new MockProvider());
  try {
    const e = incomingSchema.parse({
        platform: 'discord',
        accountId: 'bot',
        roomId: 'g:c',
        senderId: 'u',
        eventId: 'seed',
        occurredAt: Date.now(),
        text: '고마워',
      }),
      room = engine.roomFor(e),
      context = participationContext(store, e, room, c, Date.now(), 0);
    context.history = [
      { id: 'u', role: 'user', speakerId: context.speakerId, text: '질문', at: 1 },
      { id: 'a', role: 'assistant', speakerId: 'heesu', text: '응답', at: 2 },
    ];
    assert.equal(
      new LocalAutonomy().evaluate({ event: e, room, character: c, now: Date.now(), context })
        .action,
      'ignore',
    );
  } finally {
    await engine.shutdown();
    store.close();
  }
});
