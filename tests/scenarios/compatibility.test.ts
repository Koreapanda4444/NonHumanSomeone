import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteRepository } from '../../packages/storage/src/index.js';
import { Engine } from '../../packages/core/src/engine.js';
import {
  incomingSchema,
  type IncomingEvent,
  type ModelInput,
} from '../../packages/core/src/types.js';
import type { Room } from '../../packages/core/src/ports.js';
import { loadConfig } from '../../apps/server/src/config.js';
import { createObjects } from '../../apps/server/src/storage-config.js';
import { GovernedProvider, incomplete } from '../../packages/providers/src/governance.js';
import { ProviderError, post } from '../../packages/providers/src/http.js';
import { OpenAIProvider } from '../../packages/providers/src/openai.js';
import { GeminiProvider } from '../../packages/providers/src/gemini.js';
import { OpenRouterProvider } from '../../packages/providers/src/openrouter.js';
import { OpenAIImages, GeminiImages } from '../../packages/providers/src/images.js';
import { instructions } from '../../packages/core/src/style.js';
import { heesu } from '../../characters/heesu.js';
import { CharacterCatalog, characterSchema } from '../../packages/core/src/characters.js';
import { recent } from '../../packages/core/src/history.js';
import { StateService } from '../../packages/core/src/state.js';
import { MemoryService } from '../../packages/core/src/memory.js';
import { scopeFor, actorFor } from '../../packages/core/src/scopes.js';
import { imageIntent, ImageController } from '../../packages/core/src/images.js';
import { failureText } from '../../packages/core/src/failures.js';
import { Schedules, quiet } from '../../packages/core/src/schedules.js';
import { splitText, replyOrFallback } from '../../packages/adapters/src/discord/delivery.js';
import {
  DiscordAdapter,
  discordEvent,
  type DiscordInput,
  type DiscordPolicy,
} from '../../packages/adapters/src/discord/adapter.js';
import {
  DiscordCommands,
  parseCommand,
  commandAdmin,
} from '../../packages/adapters/src/discord/commands.js';
import { DiscordSettings } from '../../packages/adapters/src/discord/settings.js';
import { S3Objects } from '../../packages/storage/src/s3.js';
const ask: ModelInput = {
  system: 'rules',
  messages: [{ role: 'user', content: 'question' }],
  maxTokens: 100,
};
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
const event = (id = 'e', text = 'hello'): IncomingEvent =>
  incomingSchema.parse({
    platform: 'web',
    accountId: 'local',
    roomId: 'r',
    senderId: 'u',
    eventId: id,
    occurredAt: 100,
    text,
  });
function room(s: SqliteRepository): Room {
  const r: Room = {
    id: 'r',
    name: 'test',
    kind: 'personal',
    ownerId: 'u',
    platform: 'web',
    accountId: 'local',
    characterId: 'heesu',
    revision: 1,
    segment: 'initial',
    rating: 0,
    policyVersion: 1,
  };
  s.put('rooms', r);
  s.put('members', { id: 'member', roomId: r.id, userId: 'u', role: 'owner' });
  return r;
}
function commandFixture(s: SqliteRepository, guild = true) {
  const engine = new Engine(
    s,
    { name: 'mock', generate: async () => ({ text: 'reply.', tokens: 1 }) },
    { now: () => 1000 },
  );
  const policy: DiscordPolicy = {
    guilds: new Set(['g']),
    channels: new Set(['c']),
    dmUsers: new Set(['u']),
    admins: new Set(['u']),
    adminRoles: new Set(['role']),
  };
  const input: DiscordInput = {
    id: 'cmd',
    accountId: 'bot',
    senderId: 'u',
    bot: false,
    channelId: guild ? 'c' : 'dm',
    ...(guild ? { guildId: 'g' } : {}),
    text: '!status',
    mentioned: false,
    send: async () => 'remote',
  };
  const commands = new DiscordCommands(engine, policy);
  const run = (text: string, id = text) =>
    commands.execute({ ...input, id, text }, parseCommand(text)!);
  return { engine, policy, input, commands, run };
}
function check(
  id: string,
  disposition: 'maintained' | 'changed' | 'retired',
  contract: string,
  verify: (s: SqliteRepository) => unknown | Promise<unknown>,
) {
  test(`${id} [${disposition}] ${contract}`, async () => {
    const s = new SqliteRepository();
    try {
      await verify(s);
    } finally {
      s.close();
    }
  });
}
check(
  'R01',
  'maintained',
  'instructions recent turns and latest user input retain order',
  async (s) => {
    const seen: ModelInput[] = [];
    const e = new Engine(
      s,
      {
        name: 'fake',
        generate: async (x) => {
          seen.push(x);
          return { text: 'reply.', tokens: 1 };
        },
      },
      { now: () => 1000 },
    );
    await e.receive(event('old', 'old-user'));
    await e.receive(event('new', 'current-user'));
    assert.match(seen[1]!.system, /fictional/);
    assert.deepEqual(
      seen[1]!.messages.map((m) => m.content),
      ['old-user', 'reply.', 'current-user'],
    );
  },
);
check('R02', 'changed', 'token-limited replies receive one bounded full rewrite', async (s) => {
  const seen: ModelInput[] = [];
  const p = new GovernedProvider(
    {
      name: 'fake',
      generate: async (x) => {
        seen.push(x);
        return seen.length === 1
          ? { text: 'partial', tokens: 1, incomplete: true }
          : { text: 'complete.', tokens: 1 };
      },
    },
    s,
    10,
    undefined,
    async () => {},
  );
  assert.equal((await p.generate(ask)).text, 'complete.');
  assert.equal(seen.length, 2);
  assert.match(seen[1]!.messages.at(-1)!.content, /complete/);
});
check(
  'R03',
  'changed',
  'unfinished grammar is replaced atomically within the same budget',
  async (s) => {
    let n = 0;
    const p = new GovernedProvider(
      {
        name: 'fake',
        generate: async () => ({ text: ++n === 1 ? '나는 너무' : '완성된 문장이야.', tokens: 1 }),
      },
      s,
      10,
      undefined,
      async () => {},
    );
    assert.equal((await p.generate(ask)).text, '완성된 문장이야.');
    assert.equal(n, 2);
  },
);
check('R04', 'maintained', 'empty text receives one correction attempt', async (s) => {
  let n = 0;
  const p = new GovernedProvider(
    { name: 'fake', generate: async () => ({ text: ++n === 1 ? '' : 'reply.', tokens: 1 }) },
    s,
    10,
    undefined,
    async () => {},
  );
  assert.equal((await p.generate(ask)).text, 'reply.');
  assert.equal(n, 2);
});
check('R05', 'changed', 'default character length is now one to three complete sentences', () => {
  assert.match(instructions(heesu), /Use 1 complete sentences/);
  assert.match(instructions(heesu, { length: 'rich' }), /4–6/);
});
check(
  'R06',
  'changed',
  'age relation and explicitly chosen address are independent of rating',
  () => {
    const prompt = instructions(heesu, { relation: 'up', address: '테스터' }, 0);
    assert.match(prompt, /relation=up/);
    assert.match(prompt, /ceiling=0/);
    assert.match(prompt, /테스터/);
  },
);
check('R07', 'maintained', 'dangling Korean endings are detected for bounded repair', () => {
  assert.ok(incomplete('나는 너무'));
  assert.ok(incomplete('연락해서'));
  assert.equal(incomplete('완성된 문장이야.'), false);
});
check(
  'R08',
  'retired',
  'fragment concatenation is replaced by one complete corrected answer',
  async (s) => {
    let n = 0;
    const p = new GovernedProvider(
      {
        name: 'fake',
        generate: async () => ({
          text: ++n === 1 ? '안녕하' : '안녕하세요.',
          tokens: 1,
          incomplete: n === 1,
        }),
      },
      s,
      10,
      undefined,
      async () => {},
    );
    assert.equal((await p.generate(ask)).text, '안녕하세요.');
  },
);
check('R09', 'maintained', 'OpenRouter credentials stay on its endpoint', async () => {
  await new OpenRouterProvider('synthetic-router', 'test', async (url, init) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer synthetic-router');
    return Response.json({ choices: [{ message: { content: 'ok.' } }] });
  }).generate(ask);
});
check('R10', 'changed', 'token-free mock is the startup default', () =>
  assert.equal(loadConfig({}).provider, 'mock'),
);
check(
  'R11',
  'changed',
  'Gemini uses native content roles instead of an OpenAI-compatible endpoint',
  async () => {
    await new GeminiProvider('synthetic', 'test', async (url, init) => {
      assert.match(String(url), /generativelanguage.googleapis.com/);
      assert.equal(JSON.parse(String(init?.body)).contents[0].role, 'user');
      return Response.json({ candidates: [{ content: { parts: [{ text: 'ok.' }] } }] });
    }).generate(ask);
  },
);
check('R12', 'maintained', 'text and image providers own independent credentials', async () => {
  const keys: string[] = [];
  await new OpenRouterProvider('synthetic-router', 'test', async (_u, i) => {
    keys.push(new Headers(i?.headers).get('Authorization')!);
    return Response.json({ choices: [{ message: { content: 'ok.' } }] });
  }).generate(ask);
  await new GeminiImages('synthetic-image', 'test', async (_u, i) => {
    keys.push(new Headers(i?.headers).get('x-goog-api-key')!);
    return Response.json({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }],
    });
  }).generate('scene');
  assert.deepEqual(keys, ['Bearer synthetic-router', 'synthetic-image']);
});
check('R13', 'maintained', 'another provider key cannot satisfy OpenRouter configuration', () =>
  assert.throws(() =>
    loadConfig({
      TEXT_PROVIDER: 'openrouter',
      OPENROUTER_MODEL: 'test',
      OPENAI_API_KEY: 'synthetic',
    }),
  ),
);
check(
  'R14',
  'changed',
  'Gemini image configuration uses the native image response contract',
  async () => {
    const result = await new GeminiImages('synthetic', 'test', async () =>
      Response.json({
        candidates: [
          { content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } },
        ],
      }),
    ).generate('scene');
    assert.equal(result.mime, 'image/png');
  },
);
check('R15', 'maintained', 'Gemini text requires its own key', () =>
  assert.throws(() => loadConfig({ TEXT_PROVIDER: 'gemini', GEMINI_MODEL: 'test' })),
);
check('R16', 'maintained', 'invalid network ports are rejected', () =>
  assert.throws(() => loadConfig({ PORT: '70000' })),
);
check('R17', 'maintained', 'invalid recent-history length is rejected', () =>
  assert.throws(() => loadConfig({ HISTORY_LIMIT: '101' })),
);
check('R18', 'maintained', 'unknown reply styles are rejected', () =>
  assert.throws(() => loadConfig({ REPLY_STYLE: 'huge' })),
);
check('R19', 'maintained', 'unknown age relations are rejected', () =>
  assert.throws(() => loadConfig({ AGE_RELATION: 'older' })),
);
check('R20', 'maintained', 'negative retention is rejected', () =>
  assert.throws(() => loadConfig({ MEMORY_TTL_DAYS: '-1' })),
);
check('R21', 'changed', 'partial Instagram configuration disables only that integration', () => {
  const c = loadConfig({ META_VERIFY_TOKEN: 'synthetic' });
  assert.equal(c.instagram, false);
  assert.ok(c.errors.instagram);
  assert.equal(c.provider, 'mock');
});
check('R22', 'maintained', 'placeholder credentials count as missing', () =>
  assert.throws(() =>
    loadConfig({
      TEXT_PROVIDER: 'openai',
      OPENAI_MODEL: 'test',
      OPENAI_API_KEY: 'replace-with-key',
    }),
  ),
);
check('R23', 'maintained', 'selected S3 storage rejects incomplete settings', () =>
  assert.throws(
    () => createObjects('.data', { MEDIA_BACKEND: 's3', S3_ENDPOINT: 'https://storage.example' }),
    /Incomplete/,
  ),
);
check(
  'R24',
  'retired',
  'provider response references are replaced by locally rebuilt history',
  async () => {
    await new OpenAIProvider('synthetic', 'test', async (_u, i) => {
      const body = JSON.parse(String(i?.body));
      assert.equal(body.previous_response_id, undefined);
      assert.equal(body.store, false);
      return Response.json({ output: [] });
    }).generate(ask);
  },
);
check('R25', 'retired', 'opaque previous-response fields are not accepted as input memory', () =>
  assert.throws(() => incomingSchema.parse({ ...event(), previousResponseId: '' })),
);
check('R26', 'maintained', 'interaction and reminder timestamps remain separate', async (s) => {
  const r = room(s),
    state = new StateService(s);
  state.delivered(r, heesu, 100, 'hello');
  const schedules = new Schedules(s, 100),
    item = schedules.create(
      'u',
      {
        roomId: r.id,
        dueAt: 200,
        timezone: 'UTC',
        text: 'reminder',
        kind: 'reminder',
        consent: true,
        quietStart: '00:00',
        quietEnd: '00:00',
      },
      100,
    );
  await schedules.tick(200, async () => {});
  assert.equal(state.read(r, heesu, 200).lastInteractionAt, 100);
  assert.equal(s.get<{ id: string; sentAt: number }>('schedules', item.id)?.sentAt, 200);
});
check('R27', 'maintained', 'recent context trims to its configured length', async (s) => {
  const seen: ModelInput[] = [];
  const e = new Engine(
    s,
    {
      name: 'fake',
      generate: async (x) => {
        seen.push(x);
        return { text: 'ok.', tokens: 1 };
      },
    },
    undefined,
    { historyLimit: 3 },
  );
  await e.receive(event('one', 'first'));
  await e.receive(event('two', 'second'));
  await e.receive(event('three', 'third'));
  assert.ok(seen.at(-1)!.messages.length <= 3);
  assert.doesNotMatch(JSON.stringify(seen.at(-1)), /first/);
});
check('R28', 'changed', 'memory deletion retains independent interaction timing', async (s) => {
  const e = new Engine(
    s,
    { name: 'fake', generate: async () => ({ text: 'ok.', tokens: 1 }) },
    { now: () => 1000 },
  );
  await e.receive(event('source', '게임'));
  const r = s.get<Room>('rooms', 'r')!,
    service = new MemoryService(s),
    state = s.list('interaction_states');
  const m = service.propose(
    { actorId: 'u', room: r, now: 1000, cap: 0 },
    '게임 사실',
    ['["web","local","source"]:user'],
    true,
  );
  service.delete({ actorId: 'u', room: r, now: 1001, cap: 0 }, m.id);
  assert.deepEqual(s.list('interaction_states'), state);
});
check(
  'R29',
  'maintained',
  'expired context is excluded while timing records persist',
  async (s) => {
    let at = 1000;
    const e = new Engine(
      s,
      { name: 'fake', generate: async () => ({ text: 'ok.', tokens: 1 }) },
      { now: () => at },
      { ttlDays: 1 },
    );
    await e.receive(event());
    const r = s.get<Room>('rooms', 'r')!;
    at += 86400000;
    assert.equal(recent(e.turns('r'), r, at, 0).length, 0);
    assert.equal(s.list('interaction_states').length, 1);
  },
);
check('R30', 'maintained', 'long Discord output splits under the UTF-16 limit', () =>
  assert.ok(splitText('가😀'.repeat(1500)).every((c) => c.length <= 2000)),
);
check('R31', 'maintained', 'short Discord output remains one part', () =>
  assert.deepEqual(splitText('hello'), ['hello']),
);
check('R32', 'maintained', 'missing reply references fall back to a channel send', async () =>
  assert.equal(
    await replyOrFallback(
      async () => {
        throw { code: 10008 };
      },
      async () => 'fallback',
    ),
    'fallback',
  ),
);
check('R33', 'changed', 'unmentioned commands work only in allowlisted channels', async (s) => {
  const f = commandFixture(s);
  const a = new DiscordAdapter(f.engine, f.policy, 0);
  let sent = 0;
  await a.handle({
    ...f.input,
    send: async () => {
      sent++;
      return 'id';
    },
  });
  assert.equal(sent, 1);
  a.stop();
});
check('R34', 'maintained', 'paused guilds still permit authorized resume commands', async (s) => {
  const f = commandFixture(s);
  await f.run('!server off', 'off');
  assert.equal(new DiscordSettings(s).get('g').disabled, true);
  await f.run('!server on', 'on');
  assert.equal(new DiscordSettings(s).get('g').disabled, false);
});
check('R35', 'changed', 'an empty admin configuration denies modifications', (s) => {
  const f = commandFixture(s);
  f.policy.admins.clear();
  f.policy.adminRoles.clear();
  assert.equal(commandAdmin(f.input, f.policy), false);
});
check('R36', 'maintained', 'legacy command parsing separates name and arguments', () => {
  assert.deepEqual(parseCommand('!image off'), { name: 'image', args: ['off'] });
  assert.equal(parseCommand('hello'), undefined);
});
check(
  'R37',
  'changed',
  'DM reset opens a new segment while preserving the old record',
  async (s) => {
    const f = commandFixture(s, false),
      input = discordEvent({ ...f.input, text: 'old secret', id: 'old' }, 1000);
    await f.engine.receive(input);
    const r = f.engine.roomFor(input),
      segment = r.segment;
    await f.run('!reset', 'reset');
    assert.notEqual(s.get<Room>('rooms', r.id)?.segment, segment);
    assert.ok(f.engine.turns(r.id).length > 0);
  },
);
check('R38', 'maintained', 'unauthorized setting changes are refused', async (s) => {
  const f = commandFixture(s);
  f.policy.admins.clear();
  assert.match((await f.run('!image off'))!, /관리자/);
  assert.equal(new DiscordSettings(s).get('g').images, undefined);
});
check('R39', 'maintained', 'status reports effective style and memory settings', async (s) => {
  const f = commandFixture(s);
  await f.run('!style rich', 'style');
  const status = await f.run('!status', 'status');
  assert.match(status!, /reply style: rich/);
  assert.match(status!, /memory ttl days/);
});
check('R40', 'changed', 'private memory commands never disclose facts into a group', async (s) => {
  const f = commandFixture(s);
  assert.match((await f.run('!memory status'))!, /DM/);
  const dm = commandFixture(s, false);
  assert.match((await dm.run('!memory status', 'dmstatus'))!, /개인 기억/);
  assert.match((await dm.run('!memory reset', 'dmreset'))!, /초기화/);
});
check('R41', 'maintained', 'guild on and off persist independently', async (s) => {
  const f = commandFixture(s);
  await f.run('!server off');
  assert.ok(new DiscordSettings(s).get('g').disabled);
  assert.equal(new DiscordSettings(s).get('other').disabled, undefined);
});
check('R42', 'maintained', 'image command changes only the guild switch', async (s) => {
  const f = commandFixture(s);
  await f.run('!image off');
  assert.equal(new DiscordSettings(s).get('g').images, false);
});
check('R43', 'maintained', 'style command persists a validated length', async (s) => {
  const f = commandFixture(s);
  await f.run('!style short');
  assert.equal(new DiscordSettings(s).get('g').style, 'short');
});
check('R44', 'maintained', 'DMs cannot modify guild defaults', async (s) => {
  const f = commandFixture(s, false);
  assert.match((await f.run('!style rich'))!, /서버/);
  assert.equal(new DiscordSettings(s).get('g').style, undefined);
});
check(
  'R45',
  'changed',
  'character replacement preserves records in an isolated segment',
  async (s) => {
    const f = commandFixture(s),
      e = discordEvent({ ...f.input, id: 'source', text: 'old' }, 1000);
    await f.engine.receive({ ...e, mentioned: true, kind: 'message' });
    new CharacterCatalog(s).clone('heesu', 'guide');
    const old = f.engine.roomFor(e);
    await f.run('!persona guide', 'replace');
    assert.equal(s.get<Room>('rooms', old.id)?.characterId, 'guide');
    assert.notEqual(s.get<Room>('rooms', old.id)?.segment, old.segment);
    assert.ok(s.list('turns').length > 0);
  },
);
check(
  'R46',
  'maintained',
  'age relation does not choose or duplicate content-rating files',
  async (s) => {
    const f = commandFixture(s);
    await f.run('!persona heesu up');
    assert.equal(new DiscordSettings(s).get('g').relation, 'up');
    assert.equal(new CharacterCatalog(s).get('heesu').rating, 0);
  },
);
check(
  'R47',
  'maintained',
  'inline age relation suffix resolves to a stable character ID',
  async (s) => {
    const f = commandFixture(s);
    await f.run('!persona heesu-down');
    assert.equal(new DiscordSettings(s).get('g').characterId, 'heesu');
    assert.equal(new DiscordSettings(s).get('g').relation, 'down');
  },
);
check('R48', 'maintained', 'invalid age relations leave the binding unchanged', async (s) => {
  const f = commandFixture(s);
  await f.run('!persona heesu older');
  assert.equal(new DiscordSettings(s).get('g').characterId, undefined);
});
check(
  'R49',
  'changed',
  'OpenAI image requests use a configurable model and PNG bytes',
  async () => {
    await new OpenAIImages('synthetic', 'test-image', async (_u, i) => {
      const body = JSON.parse(String(i?.body));
      assert.equal(body.n, 1);
      assert.equal(body.output_format, 'png');
      return Response.json({ data: [{ b64_json: png }] });
    }).generate('scene');
  },
);
check('R50', 'changed', 'Gemini image requests use native image modalities', async () => {
  await new GeminiImages('synthetic', 'test-image', async (_u, i) => {
    assert.deepEqual(JSON.parse(String(i?.body)).generationConfig.responseModalities, [
      'TEXT',
      'IMAGE',
    ]);
    return Response.json({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }],
    });
  }).generate('scene');
});
check('R51', 'changed', 'harmful-image alternatives require confirmation', () =>
  assert.equal(imageIntent('자해 사진 보내줘').kind, 'alternative'),
);
check('R52', 'maintained', 'persona portraits are explicitly fictional', () =>
  assert.match(imageIntent('너 얼굴 사진 보여줘').prompt, /fictional/),
);
check('R53', 'maintained', 'explicit scene image requests are recognized', () =>
  assert.equal(imageIntent('고양이 그림 만들어줘').kind, 'generate'),
);
check('R54', 'maintained', 'normal conversation does not become an image request', () =>
  assert.equal(imageIntent('오늘 뭐 하고 있어?').kind, 'none'),
);
check('R55', 'maintained', 'the engine applies the active room configuration', async (s) => {
  let system = '';
  const e = new Engine(s, {
    name: 'fake',
    generate: async (input) => {
      system = input.system;
      return { text: 'ok.', tokens: 1 };
    },
  });
  s.put('settings', { id: 'room-style:r', value: { length: 'rich' } });
  await e.receive(event());
  assert.match(system, /4–6/);
});
check('R56', 'maintained', 'image actions bypass text generation', async (s) => {
  let textCalls = 0;
  const e = new Engine(
    s,
    {
      name: 'fake',
      generate: async () => {
        textCalls++;
        return { text: 'text.', tokens: 1 };
      },
    },
    undefined,
    {
      image: async () => ({ text: 'image ready.', tokens: 0, attachmentIds: ['synthetic-media'] }),
    },
  );
  const result = await e.receive(event('image', '그림 만들어줘'));
  assert.equal(result?.attachmentIds?.[0], 'synthetic-media');
  assert.equal(textCalls, 0);
});
check(
  'R57',
  'maintained',
  'unsupported Instagram image delivery is rejected before generation',
  async (s) => {
    let calls = 0;
    const c = new ImageController(
      s,
      {
        name: 'fake',
        generate: async () => {
          calls++;
          return { bytes: new Uint8Array(), mime: 'image/png' };
        },
      },
      async () => 'id',
    );
    const r = room(s);
    await c.handle({
      actorId: 'u',
      room: r,
      text: '사진 만들어줘',
      cap: 0,
      platform: 'instagram',
      deliverySupported: false,
    });
    assert.equal(calls, 0);
  },
);
check(
  'R58',
  'maintained',
  'text generation failures produce a friendly platform message',
  async (s) => {
    const e = new Engine(s, {
      name: 'fake',
      generate: async () => {
        throw Error('private provider failure');
      },
    });
    const f = commandFixture(new SqliteRepository());
    f.policy.admins.clear();
    const sent: string[] = [];
    const a = new DiscordAdapter(e, f.policy, 0);
    await a.handle({
      ...f.input,
      id: 'failure',
      text: 'hello',
      mentioned: true,
      send: async (text) => {
        sent.push(text);
        return 'remote';
      },
    });
    assert.match(sent.join(''), /답변을 만들지 못/);
    assert.doesNotMatch(sent.join(''), /private provider/);
    a.stop();
    f.engine.store instanceof SqliteRepository && f.engine.store.close();
  },
);
check('R59', 'maintained', 'billing errors are reported without leaking provider details', () => {
  assert.match(failureText('billing'), /결제|잔액/);
  assert.doesNotMatch(failureText('billing'), /private|API_KEY/);
});
check('R60', 'maintained', 'image generation failure returns a friendly message', async (s) => {
  s.put('settings', { id: 'images-enabled', value: true });
  const c = new ImageController(
    s,
    {
      name: 'fake',
      generate: async () => {
        throw Error('private image error');
      },
    },
    async () => 'id',
  );
  const result = await c.handle({
    actorId: 'u',
    room: room(s),
    text: '그림 만들어줘',
    cap: 0,
    platform: 'web',
    deliverySupported: true,
  });
  assert.match(result!.text, /만들지 못/);
  assert.doesNotMatch(result!.text, /private image/);
});
check('R61', 'changed', 'optional S3 produces a private expiring object URL', async () => {
  const s3 = new S3Objects('synthetic-bucket', {
    region: 'us-east-1',
    endpoint: 'https://storage.example',
    credentials: { accessKeyId: 'synthetic-access', secretAccessKey: 'synthetic-secret' },
  });
  const url = new URL(await s3.url('synthetic-object', 60));
  assert.ok(url.hostname.endsWith('storage.example'));
  assert.ok(url.searchParams.has('X-Amz-Signature'));
  assert.equal(url.searchParams.get('X-Amz-Expires'), '60');
});
check('R62', 'changed', 'character lookup resolves a validated published original', (s) => {
  new Engine(s, { name: 'fake', generate: async () => ({ text: 'ok.', tokens: 1 }) });
  assert.equal(new CharacterCatalog(s).get('heesu').name, '희수');
});
check('R63', 'maintained', 'missing character IDs are rejected', (s) =>
  assert.throws(() => new CharacterCatalog(s).get('missing')),
);
check('R64', 'maintained', 'path traversal is not a valid character identity', () =>
  assert.throws(() => characterSchema.parse({ ...heesu, id: '../secret' })),
);
check('R65', 'changed', 'overnight quiet hours are interpreted in an explicit timezone', () => {
  assert.ok(quiet(Date.parse('2026-12-29T14:00:00Z'), 'Asia/Seoul'));
  assert.equal(quiet(Date.parse('2026-12-29T23:00:00Z'), 'Asia/Seoul'), false);
});
check(
  'R66',
  'changed',
  'follow-up cooldown and unanswered-message suppression are persisted',
  async (s) => {
    const r = room(s),
      schedules = new Schedules(s, 100);
    const input = {
      roomId: r.id,
      dueAt: 200,
      timezone: 'UTC',
      text: 'follow up',
      kind: 'followup' as const,
      consent: true,
      quietStart: '00:00',
      quietEnd: '00:00',
    };
    schedules.create('u', input, 100);
    let sent = 0;
    await schedules.tick(200, async () => {
      sent++;
    });
    schedules.create('u', { ...input, dueAt: 300 }, 200);
    await schedules.tick(300, async () => {
      sent++;
    });
    assert.equal(sent, 1);
  },
);
check('R67', 'changed', 'a follow-up requires explicit consent and a destination', (s) => {
  const r = room(s),
    schedules = new Schedules(s, 100);
  assert.throws(() =>
    schedules.create(
      'u',
      {
        roomId: r.id,
        dueAt: 200,
        timezone: 'UTC',
        text: 'follow up',
        kind: 'followup',
        consent: false,
        quietStart: '00:00',
        quietEnd: '00:00',
      },
      100,
    ),
  );
});
check(
  'R68',
  'changed',
  'transient status and exhausted-credit errors are distinguished',
  async () => {
    await assert.rejects(
      () =>
        post(
          'https://provider.example',
          'synthetic',
          {},
          async () => new Response('{}', { status: 503 }),
        ),
      (e) => e instanceof ProviderError && e.code === 'transient',
    );
    await assert.rejects(
      () =>
        post('https://provider.example', 'synthetic', {}, async () =>
          Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 }),
        ),
      (e) => e instanceof ProviderError && e.code === 'billing',
    );
  },
);
check(
  'R69',
  'maintained',
  'a transient operation succeeds within three total attempts',
  async (s) => {
    let n = 0;
    const p = new GovernedProvider(
      {
        name: 'fake',
        generate: async () => {
          if (++n < 3) throw new ProviderError('transient', 503);
          return { text: 'success.', tokens: 1 };
        },
      },
      s,
      10,
      undefined,
      async () => {},
    );
    assert.equal((await p.generate(ask)).text, 'success.');
    assert.equal(n, 3);
  },
);
check('R70', 'changed', 'guild settings never overwrite character or server defaults', (s) => {
  const f = commandFixture(s),
    before = new CharacterCatalog(s).get('heesu');
  new DiscordSettings(s).update('g', { disabled: true, style: 'rich' });
  assert.deepEqual(new CharacterCatalog(s).get('heesu'), before);
  assert.equal(s.get('settings', 'server-rating'), undefined);
});
check('R71', 'maintained', 'effective guild settings remain isolated from other guilds', (s) => {
  new DiscordSettings(s).update('g', { style: 'rich' });
  assert.equal(new DiscordSettings(s).get('g').style, 'rich');
  assert.equal(new DiscordSettings(s).get('other').style, undefined);
});
check('R72', 'changed', 'runtime defaults survive a SQLite restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nhs-compat-'));
  const path = join(dir, 'state.sqlite');
  let store = new SqliteRepository(path);
  new DiscordSettings(store).update('g', { disabled: true, style: 'short' });
  store.close();
  store = new SqliteRepository(path);
  assert.equal(new DiscordSettings(store).get('g').style, 'short');
  assert.ok(new DiscordSettings(store).get('g').disabled);
  store.close();
  rmSync(dir, { recursive: true });
});
check('R73', 'changed', 'legacy global overrides are not imported automatically', (s) => {
  const config = loadConfig({ BOT_PERSONA: 'legacy-file', TEXT_PROVIDER: 'mock' });
  new Engine(s, { name: 'fake', generate: async () => ({ text: 'ok.', tokens: 1 }) });
  assert.equal(config.provider, 'mock');
  assert.equal(new DiscordSettings(s).get('g').style, undefined);
  assert.equal(new CharacterCatalog(s).get('heesu').id, 'heesu');
});
