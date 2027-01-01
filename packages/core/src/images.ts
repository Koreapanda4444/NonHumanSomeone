import { UsageLedger } from './usage.js';
import {
  imagePrompt,
  imageOptionsSchema,
  imageOptionsSupported,
  type ImageOptions,
  type ImageCapabilities,
  type ImageRequest,
} from './image-request.js';
import { CharacterCatalog } from './characters.js';
import type { Repository, Room } from './ports.js';
import type { Rating, Platform } from './types.js';
import { permitted } from './policy.js';
import { effectiveImages } from './effective-settings.js';
export interface ImageProvider {
  name: string;
  capabilities?: ImageCapabilities;
  model?: string;
  generate(
    prompt: string,
    signal?: AbortSignal,
    options?: ImageOptions,
  ): Promise<{ bytes: Uint8Array; mime: string }>;
}
export interface ImageIntent {
  kind: 'none' | 'confirm' | 'generate' | 'alternative';
  prompt: string;
  subject?: 'character' | 'scene';
}
export function imageIntent(text: string): ImageIntent {
  const noun = /(그림|이미지|사진|셀카|image|picture|photo|selfie)/iu.test(text);
  const portrait = /(?:너|네|니|your).*(?:얼굴|모습|외모|셀카|사진|face)|셀카|selfie/iu.test(text);
  const explicit =
    /(?:그려(?:줘)?|만들어(?:줘)?|생성해(?:줘)?|보여줘|보내줘|(?:하나|한\s*장).*줘|generate|draw|create|send|show)/iu.test(
      text,
    );
  const ambiguous =
    (noun || portrait) &&
    /(?:가능해|만들\s*수|한\s*장|하나|좀|어때\s*\?|^\s*(?:사진|그림|이미지)\s*[?？]?\s*$)/iu.test(
      text,
    );
  if (!(noun || portrait || /그려|draw/iu.test(text)) || (!explicit && !ambiguous))
    return { kind: 'none', prompt: '' };
  if (/(자해|유혈|상처|gore|self.harm)/iu.test(text))
    return {
      kind: 'alternative',
      prompt:
        'A peaceful fictional night landscape with soft lights. No injuries, blood, weapons, sexual content or harm.',
    };
  const prompt =
    (portrait
      ? 'A clearly fictional, nonsexual character portrait. '
      : 'A safe fictional scene. ') + text;
  return {
    kind: explicit ? 'generate' : 'confirm',
    prompt,
    subject: portrait ? 'character' : 'scene',
  };
}
export interface ImageGeneration {
  requestId: string;
  rootRequestId: string;
  parentTurnId?: string;
  status: 'awaiting_confirmation' | 'queued' | 'generating' | 'succeeded' | 'cancelled' | 'failed';
}
export interface ImageJobContext {
  requestId: string;
  allowed?: () => boolean;
  rootRequestId?: string;
  parentTurnId?: string;
  onState?: (state: ImageGeneration) => void;
}
export interface ImageResult {
  text: string;
  tokens: number;
  generation?: ImageGeneration;
  attachmentIds?: string[];
  confirmation?: { kind: 'image'; text: string };
}
export class ImageController {
  discard?: (actorId: string, id: string) => Promise<void>;
  management?: import('./image-settings.js').ImageManagement;
  defaults: ImageOptions = { format: 'auto', size: 'auto' };
  constructor(
    readonly store: Repository,
    public provider: ImageProvider | undefined,
    readonly save: (
      actorId: string,
      room: Room,
      bytes: Uint8Array,
      mime: string,
      provenance?: { requestId: string; rootRequestId: string; sourceTurnId: string },
    ) => Promise<string>,
    private now = () => Date.now(),
    public dailyLimit = 10,
  ) {}
  reserveGeneration(context: import('./types.js').ModelContext) {
    const provider = this.provider;
    if (!provider) throw Error('configuration_unavailable');
    const at = this.now(),
      day = new Date(at).setUTCHours(0, 0, 0, 0),
      id = 'image:' + crypto.randomUUID(),
      ledger = new UsageLedger(this.store, this.now);
    this.store.transaction(() => {
      const calls = this.store
        .list<{ id: string; provider: string; at: number }>('usage')
        .filter((u) => u.provider === provider.name + ':image' && u.at >= day).length;
      if (calls >= this.dailyLimit) throw Error('daily_limit');
      ledger.reserve({
        id,
        provider: provider.name + ':image',
        providerId: provider.name,
        model: provider.model,
        task: 'image',
        kind: 'image',
        reservation: { images: 1 },
        context,
      });
    });
    return { id, ledger, provider };
  }
  async handle(input: {
    actorId: string;
    room: Room;
    text: string;
    confirmed?: boolean;
    cap: Rating;
    platform: Platform;
    deliverySupported: boolean;
    signal?: AbortSignal;
    options?: Partial<ImageOptions>;
    job?: ImageJobContext;
  }): Promise<ImageResult | undefined> {
    const intent = imageIntent(input.text);
    if (intent.kind === 'none') return;
    const requestId = input.job?.requestId ?? crypto.randomUUID(),
      rootRequestId = input.job?.rootRequestId ?? requestId;
    const state = (status: ImageGeneration['status']) => {
      const value: ImageGeneration = {
        requestId,
        rootRequestId,
        parentTurnId: input.job?.parentTurnId,
        status,
      };
      input.job?.onState?.(value);
      return value;
    };
    if (!input.deliverySupported)
      return {
        text: '이 플랫폼의 이미지 전송 조건을 먼저 확인해야 해. 아직 이미지를 생성하지 않았어.',
        tokens: 0,
      };
    if (!effectiveImages(this.store, input.room, Boolean(this.provider)).enabled || !this.provider)
      return {
        text: '이미지 생성이 꺼져 있거나 공급자가 설정되지 않았어. 소유자가 웹 운영 설정을 확인해줘.',
        tokens: 0,
      };
    if ((intent.kind === 'confirm' || intent.kind === 'alternative') && !input.confirmed)
      return {
        text:
          intent.kind === 'alternative'
            ? '다치거나 피가 나는 장면 대신 차분한 밤 풍경으로 만들까?'
            : '이미지를 생성하길 원하는 거야? 확인한 뒤에 만들게.',
        tokens: 0,
        confirmation: { kind: 'image', text: input.text },
        generation: state('awaiting_confirmation'),
      };
    if (!permitted(intent.kind === 'alternative' ? intent.prompt : input.text, input.cap))
      return { text: '이 대화의 표현 범위 안에서 요청을 바꿔줘.', tokens: 0 };
    const options = imageOptionsSchema.parse({ ...this.defaults, ...input.options });
    if (!imageOptionsSupported(this.provider.capabilities, options))
      return {
        text: '이 이미지 공급자는 선택한 형식 또는 크기를 지원하지 않아. 지원 설정을 확인해줘. 아직 생성하지 않았어.',
        tokens: 0,
      };
    const { id, ledger, provider } = this.reserveGeneration({
      actorId: input.actorId,
      roomId: input.room.id,
      characterId: input.room.characterId,
      requestId: input.job?.requestId,
      temporary: input.room.kind === 'temporary',
    });
    state('queued');
    try {
      input.signal?.throwIfAborted();
      if (input.job?.allowed && !input.job.allowed()) throw Error('scope_changed');
      state('generating');
      const character =
        intent.subject === 'character' &&
        this.store.get('character_revisions', input.room.characterId + ':' + input.room.revision)
          ? new CharacterCatalog(this.store).revision(input.room.characterId, input.room.revision)
          : undefined;
      const appearance = character?.presentation.appearance;
      const request: ImageRequest = {
        subject: intent.subject ?? 'scene',
        appearance: appearance
          ? {
              characterId: input.room.characterId,
              revision: input.room.revision,
              definition: appearance,
            }
          : null,
        scene:
          intent.kind === 'alternative'
            ? intent.prompt
            : intent.subject === 'character'
              ? 'Fictional character portrait'
              : 'Fictional scene',
        userRequest:
          intent.kind === 'alternative'
            ? 'Create the confirmed peaceful alternative scene.'
            : input.text,
      };
      const result = await provider.generate(imagePrompt(request), input.signal, options);
      ledger.observe(id, { images: 1, source: 'measured' });
      input.signal?.throwIfAborted();
      if (input.job?.allowed && !input.job.allowed()) throw Error('scope_changed');
      const mediaId = await this.save(input.actorId, input.room, result.bytes, result.mime, {
        requestId,
        rootRequestId,
        sourceTurnId: requestId + ':assistant',
      });
      if (input.signal?.aborted || (input.job?.allowed && !input.job.allowed())) {
        await this.discard?.(input.actorId, mediaId);
        input.signal?.throwIfAborted();
        throw Error('scope_changed');
      }
      ledger.finish(id, 'success');
      return {
        text: '이미지를 만들었어.',
        tokens: 0,
        attachmentIds: [mediaId],
        generation: state('succeeded'),
      };
    } catch {
      ledger.finish(
        id,
        input.signal?.aborted || (input.job?.allowed && !input.job.allowed())
          ? 'cancelled'
          : 'failed',
        'generation_failed',
      );
      return {
        generation: state(
          input.signal?.aborted || (input.job?.allowed && !input.job.allowed())
            ? 'cancelled'
            : 'failed',
        ),
        text: '이미지를 만들지 못했어. 설정이나 공급자 상태를 확인한 뒤 다시 시도해줘.',
        tokens: 0,
      };
    }
  }
}
