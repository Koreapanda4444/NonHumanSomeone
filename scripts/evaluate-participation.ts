import { ParticipationDiagnostics } from '../packages/core/src/participation-diagnostics.js';
import { utteranceIntent } from '../packages/core/src/utterance-intent.js';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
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
import { directedToBot } from '../packages/core/src/decision.js';
const modes: ParticipationMode[] = ['OFF', 'MENTION', 'CONVERSATION', 'AUTO', 'ALWAYS'];
const active = modes.filter((x) => x !== 'OFF');
export async function evaluateParticipation() {
  const results = [];
  for (const mode of modes) {
    const store = new SqliteRepository();
    let now = 1000,
      calls = 0,
      sends = 0;
    const engine = new Engine(
      store,
      {
        name: 'participation-evaluation-mock',
        generate: async () => {
          calls++;
          return { text: '게임 구조를 정리했어.', tokens: 1 };
        },
      },
      { now: () => now },
    );
    const adapter = new DiscordAdapter(
      engine,
      {
        guilds: new Set(['g']),
        channels: new Set(['c']),
        dmUsers: new Set(),
        admins: new Set(),
        adminRoles: new Set(),
      },
      0,
    );
    const base: DiscordInput = {
      id: '',
      accountId: 'bot',
      senderId: 'a',
      bot: false,
      guildId: 'g',
      channelId: 'c',
      text: '',
      mentioned: false,
      send: async () => {
        sends++;
        return 'remote-' + sends;
      },
      react: async () => {
        sends++;
      },
    };
    const room = engine.roomFor(discordEvent({ ...base, id: 'init' }, now));
    new ParticipationModes(store).setRoom(room, mode);
    const dialogue: {
      id: string;
      patch: Partial<DiscordInput>;
      expected: ParticipationMode[];
      gap?: number;
      duplicate?: boolean;
      forbidden?: boolean;
    }[] = [
      { id: 'name', patch: { text: '희수야' }, expected: ['ALWAYS'] },
      {
        id: 'human-target',
        patch: { senderId: 'b', text: '점심 어디서 먹을까?', replyTo: 'human', replyAuthorId: 'a' },
        expected: ['ALWAYS'],
        forbidden: mode !== 'ALWAYS',
      },
      {
        id: 'bot-mention',
        patch: { text: '<@bot> 게임 구조 알려줘', mentionTargets: ['bot'] },
        expected: active,
      },
      {
        id: 'followup',
        patch: { text: '그건 얼마야?' },
        expected: ['CONVERSATION', 'AUTO', 'ALWAYS'],
      },
      { id: 'other-laughter', patch: { senderId: 'b', text: 'ㅋㅋ' }, expected: ['ALWAYS'] },
      { id: 'shift', patch: { text: '다른 얘기 내일 학교 행사' }, expected: ['ALWAYS'] },
      {
        id: 'open',
        gap: 700000,
        patch: { senderId: 'c', text: '게임 구조는 어떻게 해?' },
        expected: ['AUTO', 'ALWAYS'],
      },
      {
        id: 'reply',
        patch: { senderId: 'b', text: '예시도 알려줘', replyTo: 'bot-msg', replyAuthorId: 'bot' },
        expected: active,
        duplicate: true,
      },
      {
        id: 'blocked',
        patch: { channelId: 'blocked', text: '<@bot> 게임', mentionTargets: ['bot'] },
        expected: [],
      },
      { id: 'system', patch: { system: true, text: '게임' }, expected: [] },
      { id: 'bot', patch: { bot: true, text: '게임' }, expected: [] },
    ];
    const observations = [];
    let forbiddenInterventions = 0,
      duplicateSends = 0,
      blockedSends = 0,
      nameDirectCalls = 0,
      omissions = 0,
      unexpected = 0;
    try {
      for (const item of dialogue) {
        now += item.gap ?? 2000;
        const input = { ...base, ...item.patch, id: item.id };
        const event = discordEvent(input, now);
        const before = sends,
          beforeCalls = calls,
          start = performance.now();
        await adapter.handle(input);
        const decision = new ParticipationDiagnostics(store)
          .recent(now, room.id)
          .find((d) => d.at === now);
        if (item.id === 'name' && (directedToBot(event) || decision?.reasonCode === 'direct'))
          nameDirectCalls++;
        const elapsedMs = performance.now() - start;
        const delta = sends - before;
        if (item.duplicate) {
          await adapter.handle(input);
          duplicateSends += sends - before - delta;
        }
        if (item.forbidden) forbiddenInterventions += delta;
        if (item.id === 'blocked') blockedSends += delta;
        const expected = item.expected.includes(mode) ? 1 : 0;
        omissions += Number(delta < expected);
        unexpected += Number(delta > expected);
        observations.push({
          id: item.id,
          sender: input.senderId,
          expected,
          sends: delta,
          modelCalls: calls - beforeCalls,
          elapsedMs,
          intent: utteranceIntent(event.text),
          reason: decision?.reasonCode ?? 'adapter_filtered',
          decisionRecorded: Boolean(decision),
          behavior: decision?.behavior ?? 'FILTERED',
          generationRecorded: decision?.generationCalled ?? false,
          classificationRecorded: decision?.classificationCalled ?? false,
        });
        assert.equal(delta, expected, `${mode}/${item.id}`);
        assert.equal(calls - beforeCalls, expected, `${mode}/${item.id} model calls`);
      }
      const latencies = observations
        .filter((x) => x.sends)
        .map((x) => x.elapsedMs)
        .sort((a, b) => a - b);
      const percentile = (q: number) =>
        latencies.length
          ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))]
          : null;
      const row = {
        mode,
        inputs: dialogue.length,
        sends,
        frequency: sends / dialogue.length,
        modelCalls: calls,
        latencyMs: { p50: percentile(0.5), p95: percentile(0.95), max: latencies.at(-1) ?? null },
        nameDirectCalls,
        blockedSends,
        duplicateSends,
        forbiddenInterventions,
        omissions,
        unexpected,
        observations,
      };
      for (const key of [
        'nameDirectCalls',
        'blockedSends',
        'duplicateSends',
        'forbiddenInterventions',
        'omissions',
        'unexpected',
      ] as const)
        assert.equal(row[key], 0, `${mode}/${key}`);
      results.push(row);
    } finally {
      adapter.stop();
      await engine.shutdown();
      store.close();
    }
  }
  return {
    transport: 'real DiscordAdapter and NHS Engine; synthetic Discord account',
    provider: 'deterministic mock; latency is local, not external model latency',
    alwaysContract:
      'ALWAYS intentionally answers valid human input in its dedicated channel. Human-target intervention is forbidden in the selective modes; name-only input never becomes a direct invocation.',
    results,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await evaluateParticipation(), null, 2));
