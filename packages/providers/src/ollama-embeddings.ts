import { UsageLedger, tokenUsage } from '../../core/src/usage.js';
import type { Repository } from '../../core/src/ports.js';
import type { ModelContext } from '../../core/src/types.js';
import { z } from 'zod';
import { embeddingConfigSchema, type EmbeddingPort } from '../../core/src/embeddings.js';
export class OllamaEmbeddings implements EmbeddingPort {
  readonly name = 'ollama';
  readonly model: string;
  readonly version: string;
  readonly endpoint: string;
  constructor(
    config: { endpoint: string; model: string; version: string },
    readonly transport: typeof fetch = fetch,
    readonly store?: Repository,
  ) {
    const value = embeddingConfigSchema.parse(config);
    this.model = value.model;
    this.version = value.version;
    this.endpoint = value.endpoint;
  }
  async embed(texts: string[], signal?: AbortSignal, context?: ModelContext) {
    z.array(z.string().min(1).max(4000)).min(1).max(16).parse(texts);
    signal?.throwIfAborted();
    const ledger = this.store ? new UsageLedger(this.store) : undefined,
      reservation = ledger?.reserve({
        provider: this.name,
        model: this.model,
        task: 'embedding',
        kind: 'embedding',
        reservation: {
          inputTokens: texts.reduce((n, t) => n + Buffer.byteLength(t, 'utf8') + 1024, 0),
          totalTokens: texts.reduce((n, t) => n + Buffer.byteLength(t, 'utf8') + 1024, 0),
        },
        context,
      });
    try {
      const response = await this.transport(new URL('/api/embed', this.endpoint), {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, input: texts, truncate: false }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
          : AbortSignal.timeout(8000),
      });
      if (!response.ok) throw Error('Local embedding model unavailable');
      const parsed = z
        .object({
          embeddings: z.array(z.array(z.number().finite())),
          prompt_eval_count: z.number().int().nonnegative().optional(),
        })
        .parse(await response.json());
      if (reservation) {
        ledger!.observe(
          reservation.id,
          tokenUsage(parsed.prompt_eval_count, undefined, parsed.prompt_eval_count),
        );
        signal?.throwIfAborted();
        ledger!.finish(reservation.id, 'success');
      }
      return parsed.embeddings;
    } catch (e) {
      if (reservation)
        ledger!.finish(
          reservation.id,
          signal?.aborted ? 'cancelled' : 'failed',
          'embedding_failed',
        );
      throw e;
    }
  }
}
