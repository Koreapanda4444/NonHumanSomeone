import { Reactions } from '../../../packages/core/src/reactions.js';
import {
  imageConfigurationSchema,
  type ImageConfiguration,
} from '../../../packages/core/src/image-settings.js';
import { imageOptionsSupported } from '../../../packages/core/src/image-request.js';
import { prepareAttachments } from './attachments.js';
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
  instagramImages:
    boolean | ((event: import('../../../packages/core/src/types.js').IncomingEvent) => boolean),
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
    async (actor, room, bytes, mime, provenance) =>
      (
        await media.create(
          actor,
          room.id,
          Buffer.from(bytes),
          mime,
          'generated-image',
          86400000,
          provenance,
        )
      ).id,
    undefined,
    Number.isInteger(daily) && daily > 0 ? daily : 10,
  );
  controller.discard = (actor, id) => media.delete(actor, id);
  engine.options.mediaAllowed = (turn, event, room) => {
    try {
      for (const id of [...event.attachments.map((a) => a.id), ...(turn.attachmentIds ?? [])])
        if (media.metadata(actorFor(engine.store, event), id).roomId !== room.id) return false;
      return true;
    } catch {
      return false;
    }
  };
  const build = (name: 'openai' | 'gemini', modelId: string) => {
    if (!/^[-\w.]+$/.test(modelId)) throw Error('Image model ID required');
    const credential = name === 'openai' ? openaiKey : geminiKey;
    if (!credential) throw Error('Image provider credentials unavailable');
    return name === 'openai'
      ? new OpenAIImages(credential, modelId, transport)
      : new GeminiImages(credential, modelId, transport);
  };
  const defaults = (name: 'openai' | 'gemini'): ImageConfiguration => ({
    provider: name,
    model: env[name.toUpperCase() + '_IMAGE_MODEL']?.trim() ?? (kind === name ? (model ?? '') : ''),
    format: 'auto',
    size: 'auto',
    dailyLimit: controller.dailyLimit,
  });
  const saved = (name: 'openai' | 'gemini') =>
    imageConfigurationSchema.parse(
      engine.store.get<{ id: string; value: unknown }>('settings', 'image-config:' + name)?.value ??
        defaults(name),
    );
  let current = imageConfigurationSchema.parse(
    engine.store.get<{ id: string; value: unknown }>('settings', 'image-selected')?.value ?? {
      provider: provider?.name ?? 'disabled',
      model: provider?.model ?? '',
      format: 'auto',
      size: 'auto',
      dailyLimit: controller.dailyLimit,
    },
  );
  controller.provider = undefined;
  controller.defaults = { format: current.format, size: current.size };
  controller.dailyLimit = current.dailyLimit;
  if (current.provider !== 'disabled') {
    try {
      controller.provider = build(current.provider, current.model);
      controller.defaults = { format: current.format, size: current.size };
      controller.dailyLimit = current.dailyLimit;
    } catch {
      controller.provider = undefined;
    }
  }
  engine.store.put('settings', {
    id: 'image-runtime',
    configured: Boolean(controller.provider),
    provider: current.provider,
  });
  controller.management = {
    read: () => ({
      current,
      providers: (['openai', 'gemini'] as const).map((name) => ({
        name,
        configured: Boolean(name === 'openai' ? openaiKey : geminiKey),
        model: saved(name).model,
        capabilities:
          name === 'openai'
            ? { formats: ['auto', 'png'], sizes: ['auto', '1024x1024'] }
            : { formats: ['auto'], sizes: ['auto'] },
      })),
    }),
    update: (value) => {
      const next = imageConfigurationSchema.parse(value),
        selected = next.provider === 'disabled' ? undefined : build(next.provider, next.model);
      if (selected && !imageOptionsSupported(selected.capabilities, next))
        throw Error('Unsupported image format or size');
      engine.store.transaction(() => {
        engine.store.put('settings', { id: 'image-selected', value: next });
        if (next.provider !== 'disabled')
          engine.store.put('settings', { id: 'image-config:' + next.provider, value: next });
        engine.store.put('settings', {
          id: 'image-runtime',
          configured: Boolean(selected),
          provider: next.provider,
        });
      });
      current = next;
      controller.provider = selected;
      controller.dailyLimit = next.dailyLimit;
      controller.defaults = { format: next.format, size: next.size };
      return controller.management!.read();
    },
  };
  engine.options.image = (event, room, signal, job) => {
    const supported = () =>
      event.platform !== 'instagram' ||
      (typeof instagramImages === 'function' ? instagramImages(event) : instagramImages);
    return controller.handle({
      actorId: actorFor(engine.store, event),
      room,
      text: event.text,
      confirmed: event.imageConfirmed,
      platform: event.platform,
      signal,
      job: job ? { ...job, allowed: () => supported() && (job.allowed?.() ?? true) } : undefined,
      deliverySupported: supported(),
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
  };
  engine.options.reaction = (event, actor, room) =>
    new Reactions(engine.store).choose(actor, room, event.platform, event.eventId, (id, kind) => {
      try {
        const m = media.metadata(actor, id);
        return (
          m.roomId === room.id &&
          (kind === 'gif'
            ? m.mime === 'image/gif'
            : ['image/png', 'image/webp', 'image/jpeg'].includes(m.mime))
        );
      } catch {
        return false;
      }
    });
  engine.options.prepare = (event, actor, room, signal) =>
    prepareAttachments(
      media,
      event,
      actor,
      room,
      engine.provider.capabilities?.({ characterId: room.characterId, revision: room.revision })
        .vision ?? engine.provider.supportsVision === true,
      signal,
    );
  return controller;
}
