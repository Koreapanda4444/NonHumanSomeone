import { permitted } from './policy.js';
import { isMember, scopeFor } from './scopes.js';
import { keywordScore } from './search.js';
import type { Memory } from './memory.js';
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
  embed(
    texts: string[],
    signal?: AbortSignal,
    context?: import('./types.js').ModelContext,
  ): Promise<number[][]>;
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
  private valid(context: ReadContext) {
    const room = this.store.get<import('./ports.js').Room>('rooms', context.room.id);
    return Boolean(
      room &&
      scopeFor(room) === scopeFor(context.room) &&
      room.segment === context.room.segment &&
      room.policyVersion === context.room.policyVersion &&
      isMember(this.store, room.id, context.actorId),
    );
  }
  async search(context: ReadContext, query: string, signal?: AbortSignal, budget = 5000) {
    if (!this.valid(context) || !permitted(query, context.cap)) return [];
    const service = new MemoryService(this.store),
      fallback = () =>
        this.valid(context)
          ? service.search({ ...context, now: this.clock.now() }, query, budget)
          : [];
    if (!embeddingConfig(this.store).enabled || !this.provider) return fallback();
    const allowed = service.readable(context),
      vectors = allowed.map((memory) => ({ memory, index: this.match(memory.id, memory.text) }));
    if (!vectors.some((row) => row.index)) return fallback();
    try {
      const output = await this.provider.embed([query], signal, {
          actorId: context.actorId,
          roomId: context.room.id,
          characterId: context.room.characterId,
          temporary: context.room.kind === 'temporary',
        }),
        queryVector = z.array(z.number().finite()).min(1).parse(output[0]);
      signal?.throwIfAborted();
      if (!this.valid(context)) return [];
      const eligible = new Set(
          service.readable({ ...context, now: this.clock.now() }).map((m) => m.id),
        ),
        norm = Math.hypot(...queryVector);
      if (norm === 0) return fallback();
      const ranked = vectors
        .filter((row) => eligible.has(row.memory.id))
        .map(({ memory, index }) => {
          const lexical = keywordScore(memory, query),
            semantic =
              index && index.vector.length === queryVector.length
                ? index.vector.reduce((sum, value, i) => sum + value * queryVector[i]!, 0) /
                  (norm * Math.hypot(...index.vector))
                : 0;
          return {
            memory,
            lexical,
            semantic,
            score:
              (lexical / (lexical + 5)) * 0.55 +
              Math.max(0, semantic) * 0.35 +
              ((memory.importance ?? 50) / 100) * 0.04 +
              ((memory.confidence ?? 75) / 100) * 0.03 +
              0.03 / (1 + Math.max(0, context.now - memory.createdAt) / 2592000000),
          };
        })
        .filter((row) => row.lexical > 0 || row.semantic >= 0.72)
        .sort((a, b) => b.score - a.score || b.memory.createdAt - a.memory.createdAt);
      let remaining = budget;
      const selected: Memory[] = [];
      for (const row of ranked) {
        if (selected.length === 6) break;
        if (row.memory.text.length > remaining) continue;
        remaining -= row.memory.text.length;
        selected.push(row.memory);
      }
      return selected;
    } catch {
      if (signal?.aborted) throw signal.reason;
      return fallback();
    }
  }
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
    if (!this.valid(context) || !embeddingConfig(this.store).enabled || !this.provider)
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
            {
              actorId: context.actorId,
              roomId: context.room.id,
              characterId: context.room.characterId,
              temporary: context.room.kind === 'temporary',
            },
          ),
        );
      if (
        vectors.length !== batch.length ||
        vectors.some((v) => v.length !== vectors[0]!.length || !v.some((n) => n !== 0))
      )
        throw Error('Invalid embedding dimensions');
      signal?.throwIfAborted();
      if (!this.valid(context) || !embeddingConfig(this.store).enabled)
        return { indexed, nextOffset: null, reason: 'scope_changed' };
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
