import type { TextProvider, ModelInput, ModelOutput, ModelContext } from '../../core/src/types.js';
import type { Repository } from '../../core/src/ports.js';
import { ModelCatalog, type ModelEntry } from '../../core/src/models.js';
import { ModelRoutes } from '../../core/src/model-routing.js';
import { CharacterCatalog } from '../../core/src/characters.js';
import { GovernedProvider } from './governance.js';
import { ProviderError } from './http.js';
export class TaskRouter implements TextProvider {
  readonly name = 'router';
  constructor(
    readonly store: Repository,
    readonly primary: TextProvider,
    readonly factory: (entry: ModelEntry) => TextProvider,
    readonly dailyCalls = 100,
  ) {
    new ModelCatalog(store).syncText(primary);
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
  async generate(input: ModelInput): Promise<ModelOutput> {
    const entry = this.selected(input);
    if (input.media?.length && !entry.vision) throw new ProviderError('unsupported_vision');
    const raw = entry.id === 'runtime-text' ? this.primary : this.factory(entry);
    if (input.media?.length && !raw.supportsVision) throw new ProviderError('unsupported_vision');
    return new GovernedProvider(raw, this.store, this.dailyCalls).generate({
      ...input,
      budget: {
        inputTokens: entry.contextTokens,
        outputTokens: Math.min(input.maxTokens, entry.maxOutputTokens),
        totalTokens: entry.contextTokens + Math.min(input.maxTokens, entry.maxOutputTokens),
      },
      maxTokens: Math.min(input.maxTokens, entry.maxOutputTokens),
    });
  }
}
