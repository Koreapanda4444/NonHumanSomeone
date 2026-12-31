import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ImageController, imageIntent } from '../packages/core/src/images.js';
import { OpenAIImages, GeminiImages } from '../packages/providers/src/images.js';
import type { Room } from '../packages/core/src/ports.js';
test('C51 image intent ambiguity unsupported delivery and disabled settings never charge a provider', async () => {
  const s = new SqliteRepository();
  let calls = 0;
  const controller = new ImageController(
    s,
    {
      name: 'fake',
      generate: async () => {
        calls++;
        return { bytes: new Uint8Array([1]), mime: 'image/png' };
      },
    },
    async () => 'media',
    () => 1000,
  );
  const room: Room = {
    id: 'r',
    name: 'x',
    ownerId: 'u',
    kind: 'personal',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  };
  const input = {
    actorId: 'u',
    room,
    text: '고양이 그림 만들어줘',
    cap: 0 as const,
    platform: 'web' as const,
    deliverySupported: true,
  };
  await controller.handle(input);
  assert.equal(calls, 0);
  s.put('settings', { id: 'images-enabled', value: true });
  assert.ok((await controller.handle({ ...input, text: '사진 한 장' }))?.confirmation);
  await controller.handle({ ...input, platform: 'instagram', deliverySupported: false });
  assert.equal(calls, 0);
  assert.equal((await controller.handle(input))?.attachmentIds?.[0], 'media');
  assert.equal(calls, 1);
  assert.equal(imageIntent('오늘 뭐해?').kind, 'none');
  assert.equal(imageIntent('자해 사진 보내줘').kind, 'alternative');
  s.close();
});
test('C51 image adapters use independent OpenAI and Gemini endpoint payloads and bounded inline bytes', async () => {
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');
  const a = new OpenAIImages('synthetic-openai', 'test-image', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/images/generations');
    assert.equal(JSON.parse(String(init?.body)).n, 1);
    return Response.json({ data: [{ b64_json: png }] });
  });
  assert.equal((await a.generate('scene')).mime, 'image/png');
  const b = new GeminiImages('synthetic-gemini', 'test-image', async (url, init) => {
    assert.match(String(url), /generateContent$/);
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'synthetic-gemini');
    return Response.json({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }],
    });
  });
  assert.equal((await b.generate('scene')).bytes.length, 8);
});
test('C62 character portrait requests and explicit generation differ from ordinary image mentions', () => {
  for (const text of ['너 얼굴 보여줘', '셀카 하나 줘', '네 모습 보여줘']) {
    const intent = imageIntent(text);
    assert.equal(intent.kind, 'generate', text);
    assert.equal(intent.subject, 'character');
    assert.match(intent.prompt, /clearly fictional/i);
  }
  for (const text of ['고양이 그림 그려줘', '우주 이미지를 생성해줘', 'draw a garden'])
    assert.equal(imageIntent(text).kind, 'generate', text);
  for (const text of [
    '오늘 사진 수업 들었어',
    '사진이 좋아',
    '어제 그림 구경했어',
    '너 얼굴이 생각나',
  ])
    assert.equal(imageIntent(text).kind, 'none', text);
  for (const text of ['고양이 사진 한 장', '이미지 가능해?', '사진?'])
    assert.equal(imageIntent(text).kind, 'confirm', text);
});
