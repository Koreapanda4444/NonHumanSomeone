import { embeddingConfig } from '../../../packages/core/src/embeddings.js';
import { OllamaEmbeddings } from '../../../packages/providers/src/ollama-embeddings.js';
import type { Repository } from '../../../packages/core/src/ports.js';
export function configuredEmbedding(store: Repository) {
  const config = embeddingConfig(store);
  return config.enabled ? new OllamaEmbeddings(config, undefined, store) : undefined;
}
