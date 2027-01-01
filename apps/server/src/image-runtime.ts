import type { Engine } from '../../../packages/core/src/engine.js';
import { ImageController, type ImageProvider } from '../../../packages/core/src/images.js';
import { OpenAIImages, GeminiImages } from '../../../packages/providers/src/images.js';
import { actorFor } from '../../../packages/core/src/scopes.js';
import { ceiling } from '../../../packages/core/src/policy.js';
import { CharacterCatalog } from '../../../packages/core/src/characters.js';
import type { MediaService } from '../../../packages/storage/src/media.js';
import type { Fetch } from '../../../packages/providers/src/http.js';
export function configureImages(
  engine: Engine,
  media: MediaService,
  instagramImages: boolean,
  env: NodeJS.ProcessEnv = process.env,
  transport?: Fetch,
) {
  const kind = env.IMAGE_PROVIDER?.trim(),
    model = env.IMAGE_MODEL?.trim();
  const key = (...values: (string | undefined)[]) =>
    values.map((value) => value?.trim()).find(Boolean);
  const openaiKey = key(env.OPENAI_IMAGE_API_KEY, env.OPENAI_API_KEY);
  const geminiKey = key(env.GEMINI_IMAGE_API_KEY, env.GEMINI_API_KEY);
  let provider: ImageProvider | undefined;
  if (kind === 'openai' && model && openaiKey)
    provider = new OpenAIImages(openaiKey, model, transport);
  if (kind === 'gemini' && model && geminiKey)
    provider = new GeminiImages(geminiKey, model, transport);
  engine.store.put('settings', {
    id: 'image-runtime',
    configured: Boolean(provider),
    provider: kind ?? 'disabled',
  });
  if (!engine.store.get('settings', 'images-enabled'))
    engine.store.put('settings', { id: 'images-enabled', value: env.IMAGE_ENABLED === 'true' });
  const daily = Number(env.IMAGE_DAILY_LIMIT ?? 10);
  const controller = new ImageController(
    engine.store,
    provider,
    async (actor, room, bytes, mime) =>
      (await media.create(actor, room.id, Buffer.from(bytes), mime, 'generated-image')).id,
    undefined,
    Number.isInteger(daily) && daily > 0 ? daily : 10,
  );
  engine.options.image = (event, room, signal) =>
    controller.handle({
      actorId: actorFor(engine.store, event),
      room,
      text: event.text,
      confirmed: event.imageConfirmed,
      platform: event.platform,
      signal,
      deliverySupported: event.platform !== 'instagram' || instagramImages,
      cap: ceiling(
        room.rating,
        new CharacterCatalog(engine.store).revision(room.characterId, room.revision).rating,
        engine.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
        engine.store.get<{ id: string; value: number }>(
          'settings',
          'user-rating:' + actorFor(engine.store, event),
        )?.value ?? 0,
      ),
    });
  engine.options.prepare = async (event, actor, room) => {
    let text = '';
    const images: { mime: string; data: string }[] = [];
    for (const a of event.attachments) {
      let read;
      try {
        read = await media.read(actor, a.id);
      } catch {
        return {
          text: '',
          media: [],
          blocked:
            '첨부 파일이 만료됐거나 접근할 수 없거나 내용 형식이 일치하지 않아. 파일을 다시 확인해줘.',
        };
      }
      const { media: metadata, bytes } = read;
      if (a.mime !== metadata.mime)
        return {
          text: '',
          media: [],
          blocked: '첨부 파일의 표시 형식과 실제 형식이 일치하지 않아.',
        };
      if (metadata.roomId !== room.id) throw Error('File scope mismatch');
      if (metadata.mime === 'text/plain')
        text += `\n${metadata.name}: ${bytes.toString('utf8').slice(0, 5000)}`;
      else if (metadata.mime.startsWith('image/')) {
        if (!engine.provider.supportsVision)
          return {
            text: '',
            media: [],
            blocked:
              '현재 선택한 대화 모델은 이미지 이해가 설정되지 않았어. 이미지 지원 모델을 선택해줘. 파일은 모델로 보내지 않았어.',
          };
        images.push({ mime: metadata.mime, data: bytes.toString('base64') });
      } else
        text += `\nAttachment ${metadata.name} (${metadata.mime}) is available for download; its contents have not been parsed.`;
    }
    for (const a of event.attachments) {
      const metadata = media.metadata(actor, a.id);
      if (metadata.roomId !== room.id) throw Error('File scope changed');
    }
    return { text: text.slice(0, 8000), media: images };
  };
  return controller;
}
