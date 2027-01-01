import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { operationsOverview } from '../packages/core/src/operations-overview.js';
import { Pricebook } from '../packages/core/src/pricing.js';
import type { Room } from '../packages/core/src/ports.js';
test('C166 overview filters match usage and correlated delivery metadata without private bodies or false zero costs', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const owner = f.store.list<any>('users')[0].id,
    web = (await f.request('/rooms', 'POST', { name: 'web' })).body as Room,
    discord = { ...web, id: 'discord-room', platform: 'discord' as const };
  f.store.put('rooms', discord);
  const price = new Pricebook(f.store, () => 500).add({
    provider: 'a',
    model: 'model-a',
    task: 'text',
    currency: 'USD',
    effectiveAt: 0,
    totalPerMillion: 2,
  });
  const base = {
    provider: 'a',
    providerId: 'a',
    model: 'model-a',
    task: 'text',
    at: 1100,
    tokens: 999999,
    status: 'success',
    actorId: owner,
    roomId: web.id,
    characterId: 'heesu',
    requestId: 'event:text',
    inputTokens: 5,
    outputTokens: 5,
    totalTokens: 10,
    images: null,
    audioSeconds: null,
    source: 'reported',
    priceVersionId: price.id,
  };
  f.store.put('usage', { ...base, id: 'known', text: 'PRIVATE_USAGE_BODY' });
  f.store.put('usage', {
    ...base,
    id: 'failed',
    at: 2100,
    provider: 'b',
    providerId: 'b',
    roomId: discord.id,
    actorId: 'external-actor',
    status: 'failed',
    totalTokens: null,
    inputTokens: null,
    outputTokens: null,
    priceVersionId: null,
    category: 'transient',
  });
  f.store.put('usage', {
    ...base,
    id: 'image',
    task: 'image',
    requestId: 'image-event',
    images: 1,
    totalTokens: null,
    inputTokens: null,
    outputTokens: null,
    priceVersionId: null,
  });
  f.store.put('usage', {
    ...base,
    id: 'preview',
    provider: 'mock',
    providerId: 'mock',
    roomId: undefined,
    totalTokens: 0,
    source: 'mock',
    priceVersionId: null,
  });
  f.store.put('turns', {
    id: 'event:user',
    roomId: web.id,
    sourceEventId: 'event',
    role: 'user',
    senderId: owner,
    actorId: owner,
    sequence: 2,
    at: 1100,
    text: 'PRIVATE_USER_BODY',
    segment: web.segment,
    expiresAt: 10000,
    status: 'sent',
    rating: 0,
  });
  f.store.put('turns', {
    id: 'event:assistant',
    roomId: web.id,
    sourceEventId: 'event',
    role: 'assistant',
    senderId: 'heesu',
    sequence: 3,
    at: 1100,
    text: 'PRIVATE_TURN_BODY',
    segment: web.segment,
    expiresAt: 10000,
    status: 'unknown',
    rating: 0,
    modelRoute: { provider: 'a', model: 'model-a', fallback: false, attempts: 1 },
  });
  f.store.put('outbox', {
    id: 'out',
    actionId: 'out',
    payloadRef: 'event:assistant',
    sourceEventId: 'event',
    status: 'unknown',
    destination: { platform: 'web', accountId: 'local', roomId: web.id },
    text: 'PRIVATE_OUTBOX_BODY',
    kind: 'text',
    policyVersion: 1,
  });
  const all = (await f.request('/admin/overview')).body;
  assert.equal(all.usage.calls, 4);
  assert.equal(all.usage.totalTokens, 10);
  assert.equal(all.usage.mockCalls, 1);
  assert.equal(all.delivery.unknown, 1);
  assert.equal(all.costs.unknownCalls, 3);
  assert.equal(all.costs.billedCost, null);
  assert.ok(!JSON.stringify(all).includes('PRIVATE_'));
  assert.ok(!JSON.stringify(all).includes('999999'));
  const filtered = (
    await f.request(
      `/admin/overview?platform=web&actorId=${encodeURIComponent(owner)}&task=text&provider=a&status=success&fromAt=1000&untilAt=2000`,
    )
  ).body;
  assert.equal(filtered.usage.calls, 1);
  assert.equal(filtered.delivery.actions, 1);
  assert.equal(filtered.costs.unknownCalls, 0);
  assert.equal(filtered.costs.knownByCurrency.USD, 0.00002);
  assert.equal((await f.request('/admin/overview?task=image')).body.delivery.actions, 0);
  assert.equal((await f.request('/admin/overview?platform=unscoped')).body.usage.calls, 1);
  assert.equal((await f.request('/admin/overview?fromAt=2000&untilAt=1000')).status, 400);
  const member = f.auth.createUser('member', 'synthetic-passphrase', 'member');
  assert.equal(
    (await f.request('/admin/overview', 'GET', undefined, 'nhs=' + f.auth.session(member.id).token))
      .status,
    403,
  );
  const raw = operationsOverview(f.store, owner, {}, 3000);
  assert.equal(raw.activeCharacters.find((c) => c.id === 'heesu')?.assignedRooms, 2);
});
