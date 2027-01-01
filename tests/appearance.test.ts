import test from 'node:test';
import assert from 'node:assert/strict';
import { heesu } from '../characters/heesu.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { CharacterCatalog } from '../packages/core/src/characters.js';
import { ImageController } from '../packages/core/src/images.js';
import type { Room } from '../packages/core/src/ports.js';
test('C135 portrait appearance uses pinned character revision and never background or private room facts', async () => {
  const s = new SqliteRepository(),
    catalog = new CharacterCatalog(s),
    base = structuredClone(heesu),
    prompts: string[] = [];
  base.background = 'private-unrelated-background';
  base.presentation = {
    avatarMediaId: null,
    defaultVoice: '',
    appearance: {
      features: 'short silver hair',
      outfit: 'blue coat',
      palette: 'violet',
      style: 'watercolor',
    },
  };
  catalog.create(base);
  catalog.publish('heesu', {
    ...base,
    presentation: {
      ...base.presentation,
      appearance: { ...base.presentation.appearance, outfit: 'red coat' },
    },
  });
  catalog.create({
    ...base,
    id: 'other',
    presentation: {
      ...base.presentation,
      appearance: { ...base.presentation.appearance, outfit: 'green coat' },
    },
  });
  s.put('settings', { id: 'images-enabled', value: true });
  const controller = new ImageController(
    s,
    {
      name: 'mock',
      generate: async (p) => {
        prompts.push(p);
        return { bytes: new Uint8Array([1]), mime: 'image/png' };
      },
    },
    async () => 'asset',
  );
  const room = { id: 'r', kind: 'personal', characterId: 'heesu', revision: 1 } as Room,
    input = {
      actorId: 'u',
      room,
      text: '너 얼굴 보여줘',
      cap: 0 as const,
      platform: 'web' as const,
      deliverySupported: true,
    };
  try {
    await controller.handle(input);
    await controller.handle(input);
    assert.equal(prompts[0], prompts[1]);
    assert.match(prompts[0]!, /blue coat/);
    assert.doesNotMatch(prompts[0]!, /red coat|green coat|private-unrelated-background/);
    await controller.handle({ ...input, room: { ...room, revision: 2 } });
    assert.match(prompts[2]!, /red coat/);
    await controller.handle({ ...input, text: '정원 그림 만들어줘' });
    assert.doesNotMatch(prompts[3]!, /coat/);
    assert.equal(catalog.restore('heesu', 1).presentation.appearance?.outfit, 'blue coat');
  } finally {
    s.close();
  }
});
test('C136 image request partitions appearance scene and user text and rejects unsupported options before reservation', async () => {
  const { imagePrompt } = await import('../packages/core/src/image-request.js');
  const prompt = imagePrompt({
    subject: 'scene',
    appearance: null,
    scene: 'landscape',
    userRequest: 'user supplied details',
  });
  assert.match(
    prompt,
    /Appearance reference: null\nScene description: "landscape"\nUser image request: "user supplied details"/,
  );
  const s = new SqliteRepository();
  s.put('settings', { id: 'images-enabled', value: true });
  let calls = 0;
  const c = new ImageController(
    s,
    {
      name: 'mock',
      capabilities: { formats: ['auto', 'png'], sizes: ['auto'] },
      generate: async () => {
        calls++;
        return { bytes: new Uint8Array([1]), mime: 'image/png' };
      },
    },
    async () => 'asset',
  );
  try {
    const result = await c.handle({
      actorId: 'u',
      room: { id: 'r', kind: 'personal' } as Room,
      text: '풍경 그림 만들어줘',
      cap: 0,
      platform: 'web',
      deliverySupported: true,
      options: { format: 'webp' },
    });
    assert.match(result!.text, /지원하지/);
    assert.equal(calls, 0);
    assert.equal(s.list('usage').length, 0);
  } finally {
    s.close();
  }
});
