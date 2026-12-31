import test from 'node:test';
import assert from 'node:assert/strict';
import { httpFixture } from './http-helper.js';
import { MediaService } from '../packages/storage/src/media.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { heesu } from '../characters/heesu.js';
import { SpeechService } from '../packages/core/src/speech.js';
import type { Room } from '../packages/core/src/ports.js';
test('C92 profile assets use existing media ACL and fall back after deletion; character voice selects only supported presets', async (t) => {
  let media!: MediaService;
  const objects = new Map<string, Buffer>();
  const f = await httpFixture(t, (store) => {
    media = new MediaService(store, {
      name: 'mock',
      put: async (k, b) => {
        objects.set(k, b);
      },
      get: async (k) => objects.get(k)!,
      remove: async (k) => {
        objects.delete(k);
      },
    });
    return { media };
  });
  await f.request('/session/setup', 'POST', {
    name: 'owner',
    password: 'synthetic-passphrase',
    setupToken: 'synthetic-setup',
  });
  const user = f.store.list<{ id: string; role: string }>('users').find((u) => u.role === 'owner')!,
    cookie = 'nhs=' + f.auth.session(user.id).token;
  const room = (await f.request('/rooms', 'POST', { name: 'profile', kind: 'personal' }))
    .body as Room;
  const asset = await media.create(
      user.id,
      room.id,
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      'image/png',
      'avatar.png',
    ),
    catalog = new CharacterCatalog(f.store);
  let c = catalog.publish('heesu', {
    ...heesu,
    presentation: { avatarMediaId: asset.id, defaultVoice: 'preset-a' },
  });
  catalog.bind(room.id, 'heesu', c.revision);
  const path = '/api/v1/characters/heesu/avatar?revision=' + c.revision;
  const image = await fetch(f.url + path, { headers: { Cookie: cookie } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  await image.arrayBuffer();
  const other = f.auth.createUser('other', 'synthetic-passphrase', 'member'),
    otherCookie = 'nhs=' + f.auth.session(other.id).token;
  assert.equal((await fetch(f.url + path, { headers: { Cookie: otherCookie } })).status, 404);
  await media.delete(user.id, asset.id);
  assert.equal((await fetch(f.url + path, { headers: { Cookie: cookie } })).status, 404);
  f.store.put('settings', { id: 'voice-enabled', value: true });
  let selected: string | undefined,
    calls = 0;
  const speech = new SpeechService(
    f.store,
    { ready: true, decode: async (bytes) => ({ wav: bytes, seconds: 1 }) },
    undefined,
    {
      name: 'mock-tts',
      voices: ['preset-a'],
      synthesize: async (_text, _signal, voice) => {
        selected = voice;
        calls++;
        return new Uint8Array(44);
      },
    },
  );
  await speech.synthesize(user.id, f.store.get<Room>('rooms', room.id)!, '답변');
  assert.equal(selected, 'preset-a');
  assert.equal(calls, 1);
  c = catalog.publish('heesu', {
    ...heesu,
    presentation: { avatarMediaId: null, defaultVoice: 'unsupported' },
  });
  catalog.bind(room.id, 'heesu', c.revision);
  const before = f.store.list('usage').length;
  await assert.rejects(
    () => speech.synthesize(user.id, f.store.get<Room>('rooms', room.id)!, '답변'),
    /unsupported_character_voice/,
  );
  assert.equal(calls, 1);
  assert.equal(f.store.list('usage').length, before);
});
