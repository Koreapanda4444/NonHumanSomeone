import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
test('C42 unsaved preview and revision restoration leave conversation state independent', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const catalog = new CharacterCatalog(f.store),
    original = catalog.get('heesu');
  const { revision, active, ...draft } = original;
  const before = JSON.stringify(f.store.list('characters'));
  const preview = await f.request('/characters/heesu/preview', 'POST', {
    text: 'hello',
    character: { ...draft, style: { ...draft.style, address: '테스터' } },
  });
  assert.equal(preview.status, 200);
  assert.equal(JSON.stringify(f.store.list('characters')), before);
  assert.equal(f.store.list('turns').length, 0);
  catalog.publish('heesu', { ...draft, name: 'Revised' });
  assert.equal(
    (await f.request('/characters/heesu/restore', 'POST', { revision: 1 })).body.revision,
    3,
  );
  assert.equal(catalog.get('heesu').name, original.name);
});
test('C163 fixed-input comparison changes no room state; a second job failure preserves a labelled first result', async (t) => {
  const seen: import('../packages/core/src/types.js').ModelInput[] = [];
  const f = await httpFixture(t, undefined, {
    name: 'preview-spy',
    async generate(input) {
      seen.push(input);
      if (seen.length === 2) throw Error('synthetic unavailable');
      return { text: '안전한 미리보기 응답.', tokens: 1 };
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  await f.request('/rooms', 'POST', { name: 'unchanged' });
  const tables = [
      'rooms',
      'turns',
      'memories',
      'summaries',
      'interaction_states',
      'schedules',
      'media',
      'members',
    ] as const,
    before = tables.map((table) => JSON.stringify(f.store.list(table))),
    { revision, active, ...draft } = new CharacterCatalog(f.store).get('heesu');
  const response = await f.request('/characters/heesu/preview', 'POST', {
    text: '고정 입력',
    character: { ...draft, style: { ...draft.style, address: '가상 편집' } },
    comparisonRevision: revision,
    clientRequestId: 'preview-synthetic',
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.snapshot.question, '고정 입력');
  assert.equal(response.body.snapshot.jobsStarted, 2);
  assert.ok(response.body.text);
  assert.ok(response.body.comparison.error);
  assert.equal(seen[0]!.messages[0]!.content, seen[1]!.messages[0]!.content);
  assert.notEqual(seen[0]!.system, seen[1]!.system);
  assert.deepEqual(
    tables.map((table) => JSON.stringify(f.store.list(table))),
    before,
  );
});
test('C163 live export/review/import and selected revision clone are connected, atomic and owner-only', async (t) => {
  const f = await httpFixture(t);
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const original = (await f.request('/characters/heesu/export')).body;
  assert.equal(original.format, 'nhs.character');
  assert.equal(original.character.presentation.avatarMediaId, null);
  const document = {
    ...original,
    character: { ...original.character, name: '가져온 가상 캐릭터' },
  };
  const review = await f.request('/characters/import/review', 'POST', document);
  assert.equal(review.status, 200);
  assert.equal(new CharacterCatalog(f.store).get('heesu').revision, 1);
  assert.equal(
    (
      await f.request('/characters/import', 'POST', {
        document: review.body.document,
        expectedRevision: review.body.baseRevision,
      })
    ).status,
    200,
  );
  assert.equal(
    (await f.request('/characters/heesu/export?revision=1')).body.character.name,
    '희수',
  );
  assert.equal(
    (await f.request('/characters/import', 'POST', { document, expectedRevision: 1 })).status,
    400,
  );
  assert.equal(
    (await f.request('/characters/heesu/restore', 'POST', { revision: 1, expectedRevision: 1 }))
      .status,
    409,
  );
  assert.equal(
    (await f.request('/characters/heesu/clone', 'POST', { id: 'older-copy', revision: 1 })).body
      .name,
    '희수 사본',
  );
  const u = f.auth.createUser('member', 'synthetic-passphrase', 'member'),
    cookie = 'nhs=' + f.auth.session(u.id).token;
  assert.equal((await f.request('/characters/heesu/export', 'GET', undefined, cookie)).status, 403);
  assert.equal(
    (await f.request('/characters/import/review', 'POST', document, cookie)).status,
    403,
  );
});
test('C163 a lowered content ceiling during a preview prevents returning previously generated content', async (t) => {
  let start!: () => void, finish!: (value: { text: string; tokens: number }) => void;
  const started = new Promise<void>((r) => (start = r)),
    pending = new Promise<{ text: string; tokens: number }>((r) => (finish = r));
  const f = await httpFixture(t, undefined, {
    name: 'deferred-preview',
    async generate() {
      start();
      return pending;
    },
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const actor = f.store.list<any>('users')[0].id;
  f.store.put('settings', { id: 'server-rating', value: 12 });
  f.store.put('settings', { id: 'user-rating:' + actor, value: 12 });
  const { revision, active, ...character } = new CharacterCatalog(f.store).get('heesu');
  const response = f.request('/characters/heesu/preview', 'POST', {
    text: '한 번 인사',
    character: { ...character, rating: 12 },
  });
  await started;
  f.store.put('settings', { id: 'server-rating', value: 0 });
  finish({ text: '평범한 인사.', tokens: 1 });
  assert.equal((await response).status, 403);
});
