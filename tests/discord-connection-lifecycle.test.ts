import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Events, type Client } from 'discord.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Engine } from '../packages/core/src/engine.js';
import { MockProvider } from '../packages/providers/src/mock.js';
import { connectDiscord } from '../packages/adapters/src/discord/live.js';
const wait = async (check: () => boolean) => {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw Error('SDK fixture condition timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};
class SyntheticClient extends EventEmitter {
  user = { id: 'bot' };
  ready = false;
  destroyed = 0;
  async login(_token: string) {
    this.ready = true;
    this.emit(Events.ShardReady, 0);
    return 'synthetic';
  }
  isReady() {
    return this.ready;
  }
  async destroy() {
    this.ready = false;
    this.destroyed++;
  }
}
const policy = {
  guilds: new Set<string>(),
  channels: new Set<string>(),
  dmUsers: new Set(['u']),
  admins: new Set<string>(),
  adminRoles: new Set<string>(),
};
test('C177 synthetic Discord SDK disconnect/resume replaces the adapter without duplicating listeners, IDs or replies; close is idempotent', async () => {
  const s = new SqliteRepository(),
    provider = new MockProvider(),
    e = new Engine(s, provider),
    sdk = new SyntheticClient();
  let sent = 0;
  const c = await connectDiscord(e, 'synthetic', policy, undefined, undefined, undefined, {
    clientFactory: () => sdk as unknown as Client,
    burstDelayMs: 0,
  });
  const message = (id: string) => ({
    id,
    author: { id: 'u', bot: false, system: false },
    system: false,
    channelId: 'dm',
    guildId: null,
    channel: { isThread: () => false, sendTyping: async () => {} },
    content: '질문에 답해줘',
    mentions: { users: new Map() },
    attachments: new Map(),
    reply: async () => ({ id: 'sent-' + ++sent }),
  });
  try {
    sdk.emit(Events.MessageCreate, message('one'));
    await wait(() => sent === 1);
    const old = c.adapter;
    sdk.ready = false;
    sdk.emit(Events.ShardDisconnect, {}, 0);
    assert.equal(old.stats().stopped, true);
    sdk.emit(Events.MessageCreate, message('disconnected'));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(sent, 1);
    sdk.ready = true;
    sdk.emit(Events.ShardResume, 0, 0);
    assert.notEqual(c.adapter, old);
    assert.equal(sdk.listenerCount(Events.MessageCreate), 1);
    sdk.emit(Events.MessageCreate, message('one'));
    sdk.emit(Events.MessageCreate, message('two'));
    await wait(() => sent === 2);
    assert.equal(provider.calls, 2);
    await Promise.all([c.stop(), c.stop()]);
    assert.equal(sdk.destroyed, 1);
    assert.equal(sdk.eventNames().length, 0);
    assert.equal(e.progress.listenerCount, 0);
    assert.equal(c.adapter.stats().pending, 0);
  } finally {
    await c.stop();
    await e.shutdown();
    s.close();
  }
});
test('C177 aborting synthetic SDK login closes promptly and destroys a late successful login again before it can stay connected', async () => {
  const s = new SqliteRepository(),
    e = new Engine(s, new MockProvider()),
    sdk = new SyntheticClient(),
    abort = new AbortController();
  let release!: () => void,
    entered = false;
  sdk.login = async () => {
    entered = true;
    await new Promise<void>((r) => (release = r));
    sdk.ready = true;
    return 'synthetic';
  };
  const work = connectDiscord(e, 'synthetic', policy, undefined, undefined, abort.signal, {
    clientFactory: () => sdk as unknown as Client,
    burstDelayMs: 0,
  });
  try {
    await wait(() => entered);
    abort.abort();
    await assert.rejects(() => work, /cancelled/);
    assert.equal(sdk.destroyed, 1);
    release();
    await wait(() => sdk.destroyed === 2);
    assert.equal(sdk.ready, false);
    assert.equal(sdk.eventNames().length, 0);
  } finally {
    release?.();
    await e.shutdown();
    s.close();
  }
});
