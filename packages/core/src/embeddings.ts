import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { Repository } from './ports.js';
import type { ReadContext } from './scopes.js';
import { MemoryService } from './memory.js';
import { systemClock, type Clock } from './types.js';
export interface EmbeddingPort {
  name: string;
  model: string;
  version: string;
  embed(texts: string[], signal?: AbortSignal): Promise<number[][]>;
}
export const embeddingConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    endpoint: z
      .string()
      .url()
      .refine((value) => {
        const u = new URL(value);
        return (
          u.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) &&
          !u.username &&
          !u.password &&
          u.pathname === '/' &&
          !u.search &&
          !u.hash
        );
      }, 'Use a credential-free loopback Ollama URL')
      .default('http://127.0.0.1:11434'),
    model: z.string().min(1).max(100).default('embeddinggemma'),
    version: z.string().min(1).max(100).default('1'),
  })
  .strict();
export function embeddingConfig(store: Repository) {
  return embeddingConfigSchema.parse(
    store.get<{ id: string; value: unknown }>('settings', 'local-embeddings')?.value ?? {},
  );
}
export const memoryFingerprint = (text: string) => createHash('sha256').update(text).digest('hex');
export interface MemoryVector {
  id: string;
  memoryId: string;
  ownerId: string;
  scopeId: string;
  characterId: string;
  provider: string;
  model: string;
  version: string;
  fingerprint: string;
  vector: number[];
  at: number;
}
export class MemoryIndex {
  constructor(
    readonly store: Repository,
    readonly provider?: EmbeddingPort,
    readonly clock: Clock = systemClock,
  ) {}
  status(context: ReadContext) {
    const memories = new MemoryService(this.store).readable(context);
    return {
      enabled: embeddingConfig(this.store).enabled && Boolean(this.provider),
      eligible: memories.length,
      indexed: memories.filter((m) => Boolean(this.match(m.id, m.text))).length,
      model: this.provider?.model ?? null,
      version: this.provider?.version ?? null,
    };
  }
  match(id: string, text: string) {
    const row = this.store.get<MemoryVector>('settings', 'memory-vector:' + id);
    return row &&
      this.provider &&
      row.provider === this.provider.name &&
      row.model === this.provider.model &&
      row.version === this.provider.version &&
      row.fingerprint === memoryFingerprint(text)
      ? row
      : undefined;
  }
  async reindex(context: ReadContext, signal?: AbortSignal, offset = 0, limit = 100) {
    z.number().int().min(0).parse(offset);
    z.number().int().min(1).max(100).parse(limit);
    if (!embeddingConfig(this.store).enabled || !this.provider)
      return { indexed: 0, nextOffset: null, reason: 'disabled_or_unavailable' };
    const service = new MemoryService(this.store),
      eligible = service.readable(context),
      selected = eligible.slice(offset, offset + limit);
    let indexed = 0;
    for (let start = 0; start < selected.length; start += 16) {
      signal?.throwIfAborted();
      const batch = selected.slice(start, start + 16),
        vectors = z.array(z.array(z.number().finite()).min(1).max(8192)).parse(
          await this.provider.embed(
            batch.map((m) => m.text),
            signal,
          ),
        );
      if (
        vectors.length !== batch.length ||
        vectors.some((v) => v.length !== vectors[0]!.length || !v.some((n) => n !== 0))
      )
        throw Error('Invalid embedding dimensions');
      signal?.throwIfAborted();
      const current = service.readable({ ...context, now: this.clock.now() });
      for (const [index, memory] of batch.entries()) {
        if (!current.some((m) => m.id === memory.id && m.text === memory.text)) continue;
        this.store.put<MemoryVector>('settings', {
          id: 'memory-vector:' + memory.id,
          memoryId: memory.id,
          ownerId: memory.ownerId,
          scopeId: memory.scopeId,
          characterId: memory.characterId,
          provider: this.provider.name,
          model: this.provider.model,
          version: this.provider.version,
          fingerprint: memoryFingerprint(memory.text),
          vector: vectors[index]!,
          at: this.clock.now(),
        });
        indexed++;
      }
    }
    return {
      indexed,
      nextOffset: offset + selected.length < eligible.length ? offset + selected.length : null,
      reason: 'complete',
    };
  }
  clear(context: ReadContext) {
    const allowed = new Set(new MemoryService(this.store).readable(context).map((m) => m.id));
    for (const row of this.store.list<MemoryVector>('settings'))
      if (row.id.startsWith('memory-vector:') && allowed.has(row.memoryId))
        this.store.remove('settings', row.id);
  }
}
