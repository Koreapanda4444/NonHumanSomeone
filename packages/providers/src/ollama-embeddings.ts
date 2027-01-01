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
  ) {
    const value = embeddingConfigSchema.parse(config);
    this.model = value.model;
    this.version = value.version;
    this.endpoint = value.endpoint;
  }
  async embed(texts: string[], signal?: AbortSignal) {
    z.array(z.string().min(1).max(4000)).min(1).max(16).parse(texts);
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
    return z
      .object({ embeddings: z.array(z.array(z.number().finite())) })
      .parse(await response.json()).embeddings;
  }
}
