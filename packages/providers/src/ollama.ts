import { tokenUsage } from '../../core/src/usage.js';
import { z } from 'zod';
import type { TextProvider, ModelInput } from '../../core/src/types.js';
import { ollamaConnectionSchema, type OllamaConnection } from '../../core/src/local-models.js';
import { ProviderError, post, type Fetch } from './http.js';
const tags = z.object({
  models: z
    .array(
      z.object({
        name: z.string().min(1).max(160),
        size: z.number().nonnegative(),
        digest: z.string().max(200).optional(),
        remote_host: z.string().optional(),
        remote_model: z.string().optional(),
      }),
    )
    .max(1000),
});
export class OllamaProvider implements TextProvider {
  readonly name = 'ollama';
  constructor(
    private initial: OllamaConnection,
    private transport: Fetch = fetch,
    private read?: () => OllamaConnection,
  ) {
    ollamaConnectionSchema.parse(initial);
  }
  configuration() {
    return ollamaConnectionSchema.parse(this.read?.() ?? this.initial);
  }
  get modelId() {
    return this.configuration().model;
  }
  get supportsVision() {
    return this.configuration().vision;
  }
  async models(signal?: AbortSignal) {
    const config = this.configuration();
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await this.transport(new URL('/api/tags', config.endpoint), {
        redirect: 'error',
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
          : AbortSignal.timeout(5000),
      });
    } catch (e) {
      signal?.throwIfAborted();
      throw new ProviderError(
        e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'unavailable',
      );
    }
    if (!response.ok) throw new ProviderError('unavailable', response.status);
    try {
      return tags
        .parse(await response.json())
        .models.filter(
          (m) =>
            m.size > 0 && !m.remote_host && !m.remote_model && !/(?:[:\-]cloud)$/i.test(m.name),
        );
    } catch {
      throw new ProviderError('invalid_response');
    }
  }
  async status(signal?: AbortSignal) {
    const at = performance.now();
    try {
      const models = await this.models(signal);
      return {
        available: true,
        modelInstalled: models.some((m) => m.name === this.modelId),
        models,
        error: null,
        latencyMs: performance.now() - at,
        inferenceTested: false,
      };
    } catch (e) {
      return {
        available: false,
        modelInstalled: false,
        models: [],
        error: e instanceof ProviderError ? e.code : 'cancelled',
        latencyMs: performance.now() - at,
        inferenceTested: false,
      };
    }
  }
  async generate(input: ModelInput) {
    const config = this.configuration();
    input.signal?.throwIfAborted();
    if (input.media?.length && !config.vision) throw new ProviderError('unsupported_vision');
    const installed = await this.models(input.signal);
    if (!installed.some((m) => m.name === config.model))
      throw new ProviderError('model_unavailable');
    input.signal?.throwIfAborted();
    const raw = await post(
      new URL('/api/chat', config.endpoint).href,
      '',
      {
        model: config.model,
        stream: false,
        messages: [
          { role: 'system', content: input.system },
          ...input.messages.map((m, i) => ({
            role: m.role,
            content: m.content,
            ...(i === input.messages.length - 1 && input.media?.length
              ? { images: input.media.map((x) => x.data) }
              : {}),
          })),
        ],
        options: { num_predict: input.maxTokens },
      },
      this.transport,
      input.signal,
    );
    const r = z
      .object({
        model: z.string(),
        message: z.object({ content: z.string().max(200000) }),
        done: z.literal(true),
        done_reason: z.string().optional(),
        prompt_eval_count: z.number().int().nonnegative().optional(),
        eval_count: z.number().int().nonnegative().optional(),
      })
      .parse(raw);
    if (r.model !== config.model) throw new ProviderError('model_mismatch');
    return {
      text: r.message.content,
      tokens: (r.prompt_eval_count ?? 0) + (r.eval_count ?? 0),
      usage: tokenUsage(r.prompt_eval_count, r.eval_count, undefined),
      incomplete: r.done_reason === 'length',
    };
  }
}
