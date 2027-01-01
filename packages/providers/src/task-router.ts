import { Fallbacks, temporaryProviderFailure } from '../../core/src/fallbacks.js';
import { prepareContext } from '../../core/src/context-window.js';
import { ModelRequests } from '../../core/src/model-requests.js';
import type { TextProvider, ModelInput, ModelOutput, ModelContext } from '../../core/src/types.js';
import type { Repository } from '../../core/src/ports.js';
import { ModelCatalog, type ModelEntry } from '../../core/src/models.js';
import { ModelRoutes } from '../../core/src/model-routing.js';
import { CharacterCatalog } from '../../core/src/characters.js';
import { GovernedProvider } from './governance.js';
import { ProviderError } from './http.js';
export class TaskRouter implements TextProvider {
  readonly name = 'router';
  readonly requests: ModelRequests;
  constructor(
    readonly store: Repository,
    readonly primary: TextProvider,
    readonly factory: (entry: ModelEntry) => TextProvider,
    readonly dailyCalls = 100,
  ) {
    new ModelCatalog(store).syncText(primary);
    this.requests = new ModelRequests(store);
  }
  private selected(input: Pick<ModelInput, 'purpose' | 'context'>) {
    new ModelCatalog(this.store).syncText(this.primary);
    const ctx = input.context,
      models =
        ctx?.models ??
        (ctx?.characterId && ctx.revision
          ? new CharacterCatalog(this.store).revision(ctx.characterId, ctx.revision).models
          : {}),
      entry = new ModelRoutes(this.store).resolve(input.purpose ?? 'text', models);
    if (!entry || entry.family !== 'text') throw new ProviderError('unsupported_task');
    return entry;
  }
  capabilities(context?: ModelContext) {
    const entry = this.selected({ context });
    return {
      vision: entry.vision,
      stream: entry.stream,
      contextTokens: entry.contextTokens,
      maxOutputTokens: entry.maxOutputTokens,
    };
  }
  get modelId() {
    return this.selected({}).modelId;
  }
  get supportsVision() {
    return this.capabilities().vision;
  }
  get supportsStreaming() {
    return this.capabilities().stream;
  }
  providerFor(entry: ModelEntry) {
    return entry.id === 'runtime-text' ? this.primary : this.factory(entry);
  }
  async generate(input: ModelInput): Promise<ModelOutput> {
    const entry = this.selected(input);
    if (input.media?.length && !entry.vision) throw new ProviderError('unsupported_vision');
    const raw = this.providerFor(entry);
    if (input.media?.length && !raw.supportsVision) throw new ProviderError('unsupported_vision');
    const prepared = prepareContext(this.store, input, entry, Date.now());
    const request = {
      ...prepared.input,
      budget: {
        inputTokens: entry.contextTokens,
        outputTokens: prepared.input.maxTokens,
        totalTokens: entry.contextTokens + prepared.input.maxTokens,
      },
    };
    const fallbackService = new Fallbacks(this.store),
      fallback = fallbackService.choose(input.context?.actorId, entry.id, input.purpose ?? 'text');
    const attempts = {
      used: 0,
      limit: input.purpose === 'classification' ? 1 : (fallback?.maxAttempts ?? 3),
      stopOnTransient: Boolean(fallback),
      outputStarted: false,
    };
    return this.requests.run(request, entry.provider + ':' + entry.modelId, async (allowed) => {
      try {
        const output = await new GovernedProvider(raw, this.store, this.dailyCalls).generate({
          ...request,
          allowed: () => allowed() && (!request.allowed || request.allowed()),
          attempts,
        });
        return {
          ...output,
          routing: {
            provider: entry.provider,
            model: entry.modelId,
            fallback: false,
            attempts: attempts.used,
          },
          contextReferences: {
            summaryIds: prepared.summaryIds,
            sourceIds: request.context?.sourceIds ?? [],
          },
        };
      } catch (error) {
        const active = fallbackService.choose(
          input.context?.actorId,
          entry.id,
          input.purpose ?? 'text',
        );
        if (
          !fallback ||
          !active ||
          active.pair.id !== fallback.pair.id ||
          !allowed() ||
          attempts.used >= attempts.limit ||
          !temporaryProviderFailure(error, attempts.outputStarted || input.deliveryStarted?.())
        )
          throw error;
        const secondary = active.entry,
          provider = this.providerFor(secondary);
        if (input.media?.length && (!secondary.vision || !provider.supportsVision)) throw error;
        const alternate = prepareContext(this.store, input, secondary, Date.now());
        if (!this.requests.guard(alternate.input)) throw Error('scope_changed');
        attempts.stopOnTransient = false;
        const output = await new GovernedProvider(provider, this.store, this.dailyCalls).generate({
          ...alternate.input,
          allowed: () => allowed() && this.requests.guard(alternate.input),
          attempts,
          budget: {
            inputTokens: secondary.contextTokens,
            outputTokens: alternate.input.maxTokens,
            totalTokens: secondary.contextTokens + alternate.input.maxTokens,
          },
        });
        if (!allowed() || !this.requests.guard(alternate.input)) throw Error('scope_changed');
        return {
          ...output,
          routing: {
            provider: secondary.provider,
            model: secondary.modelId,
            fallback: true,
            attempts: attempts.used,
          },
          contextReferences: {
            summaryIds: alternate.summaryIds,
            sourceIds: alternate.input.context?.sourceIds ?? [],
          },
        };
      }
    });
  }

  clearRoom(roomId: string) {
    this.requests.clearRoom(roomId);
  }
}
