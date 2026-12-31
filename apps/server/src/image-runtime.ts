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
      const { media: metadata, bytes } = await media.read(actor, a.id);
      if (metadata.roomId !== room.id) throw Error('File scope mismatch');
      if (metadata.mime === 'text/plain')
        text += `\n${metadata.name}: ${bytes.toString('utf8').slice(0, 5000)}`;
      else if (metadata.mime.startsWith('image/'))
        images.push({ mime: metadata.mime, data: bytes.toString('base64') });
      else
        text += `\nAttachment ${metadata.name} (${metadata.mime}) is available for download; its contents have not been parsed.`;
    }
    return { text: text.slice(0, 8000), media: images };
  };
  return controller;
}
