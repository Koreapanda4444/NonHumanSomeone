import test from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../packages/core/src/engine.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import {
  DiscordAdapter,
  discordEvent,
  type DiscordInput,
} from '../packages/adapters/src/discord/adapter.js';
import {
  ParticipationModes,
  type ParticipationMode,
} from '../packages/core/src/participation-modes.js';
import { ParticipationPreferences } from '../packages/core/src/participation-preferences.js';
import { actorFor } from '../packages/core/src/scopes.js';
const modes: ParticipationMode[] = ['OFF', 'MENTION', 'CONVERSATION', 'AUTO', 'ALWAYS'];
interface Scenario {
  name: string;
  patch: Partial<DiscordInput>;
  expected: ParticipationMode[];
  seed?: boolean;
  optOut?: boolean;
  duplicate?: boolean;
}
const all = modes.filter((m) => m !== 'OFF'),
  always: ParticipationMode[] = ['ALWAYS'];
const scenarios: Scenario[] = [
  {
    name: 'actual mention',
    patch: { text: '<@bot> 게임 구조 알려줘', mentionTargets: ['bot'] },
    expected: all,
  },
  {
    name: 'bot reply',
    patch: { text: '그건 얼마야?', replyTo: 'bot-message', replyAuthorId: 'bot' },
    expected: all,
  },
  { name: 'same name human', patch: { text: '희수야' }, expected: always },
  { name: 'quoted name', patch: { text: '친구가 희수라고 했어' }, expected: always },
  {
    name: 'other bot mention',
    patch: { text: '<@otherbot> 알려줘', mentionTargets: ['otherbot'], mentioned: true },
    expected: always,
  },
  {
    name: 'human A to B',
    patch: { text: '게임 방법 알려줘', replyTo: 'human-message', replyAuthorId: 'b' },
    expected: always,
  },
  { name: 'unrelated topic', patch: { text: '내일 빨래해야겠다' }, expected: always },
  {
    name: 'open relevant question',
    patch: { text: '게임 구조는 어떻게 해?' },
    expected: ['AUTO', 'ALWAYS'],
  },
  { name: 'system message', patch: { system: true, text: '게임 구조는 어떻게 해?' }, expected: [] },
  { name: 'bot-only chain', patch: { bot: true, text: '게임 구조는 어떻게 해?' }, expected: [] },
  {
    name: 'self identity',
    patch: { senderId: 'bot', text: '게임 구조는 어떻게 해?' },
    expected: [],
  },
  {
    name: 'same speaker continuation',
    seed: true,
    patch: { text: '그건 얼마야?' },
    expected: ['CONVERSATION', 'AUTO', 'ALWAYS'],
  },
  {
    name: 'other speaker laughter',
    seed: true,
    patch: { senderId: 'b', text: 'ㅋㅋ' },
    expected: always,
  },
  {
    name: 'explicit topic change',
    seed: true,
    patch: { text: '다른 얘기 내일 학교 행사' },
    expected: always,
  },
  {
    name: 'personal automatic refusal',
    optOut: true,
    patch: { text: '게임 구조는 어떻게 해?' },
    expected: [],
  },
  {
    name: 'direct despite personal refusal',
    optOut: true,
    patch: { text: '게임 구조 알려줘', mentioned: true, mentionTargets: ['bot'] },
    expected: all,
  },
  {
    name: 'duplicate native input',
    duplicate: true,
    patch: { text: '게임 구조 알려줘', mentionTargets: ['bot'] },
    expected: all,
  },
];
test('C85 85 fixed multi-person adapter replays measure intervention, omission and provider calls separately', async (t) => {
  let evaluated = 0,
    wrongInterventions = 0,
    omissions = 0;
  for (const mode of modes)
    for (const scenario of scenarios) {
      const store = new SqliteRepository();
      let calls = 0,
        sent = 0;
      const engine = new Engine(
        store,
        {
          name: 'replay',
          generate: async () => {
            calls++;
            return { text: '검증된 응답.', tokens: 1 };
          },
        },
        { now: () => 1000 },
      );
      const policy = {
        guilds: new Set(['g']),
        channels: new Set(['c']),
        dmUsers: new Set<string>(),
        admins: new Set<string>(),
        adminRoles: new Set<string>(),
      };
      const adapter = new DiscordAdapter(engine, policy, 0);
      const base: DiscordInput = {
        id: 'event',
        accountId: 'bot',
        senderId: 'a',
        bot: false,
        guildId: 'g',
        channelId: 'c',
        text: '게임 구조 알려줘',
        mentioned: false,
        send: async () => {
          sent++;
          return 'remote';
        },
        react: async () => {
          sent++;
        },
      };
      const room = engine.roomFor(discordEvent(base, 1000));
      new ParticipationModes(store).setRoom(room, mode);
      try {
        if (scenario.seed)
          await adapter.handle({ ...base, id: 'seed', mentioned: true, mentionTargets: ['bot'] });
        if (scenario.optOut)
          new ParticipationPreferences(store).set(
            actorFor(store, discordEvent(base, 1000)),
            room,
            'room',
            false,
          );
        const beforeCalls = calls,
          beforeSent = sent,
          input = { ...base, ...scenario.patch };
        await adapter.handle(input);
        if (scenario.duplicate) await adapter.handle(input);
        const expected = scenario.expected.includes(mode),
          actual = sent > beforeSent;
        if (actual && !expected) wrongInterventions++;
        if (!actual && expected) omissions++;
        evaluated++;
        assert.equal(actual, expected, `${mode}: ${scenario.name}`);
        assert.equal(
          calls - beforeCalls,
          expected ? 1 : 0,
          `provider count ${mode}: ${scenario.name}`,
        );
      } finally {
        adapter.stop();
        await engine.shutdown();
        store.close();
      }
    }
  assert.equal(evaluated, 85);
  assert.equal(wrongInterventions, 0);
  assert.equal(omissions, 0);
  t.diagnostic(
    JSON.stringify({
      evaluated,
      wrongInterventions,
      omissions,
      transport: 'real DiscordAdapter / synthetic account',
      provider: 'mock',
    }),
  );
});
