import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { MemoryIndex } from '../packages/core/src/embeddings.js';
import type { ReadContext } from '../packages/core/src/scopes.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import type { Memory } from '../packages/core/src/memory.js';
import type { Room } from '../packages/core/src/ports.js';
export interface RetrievalCase {
  id: string;
  q: string;
  expectedIds: string[];
  allowedOwners?: string[];
}
export async function evaluateRetrieval(
  index: MemoryIndex,
  context: ReadContext,
  cases: RetrievalCase[],
) {
  let related = 0,
    hits = 0,
    unrelated = 0,
    falseRecall = 0,
    misattribution = 0,
    privacyIntrusions = 0;
  const durations: number[] = [],
    misses: string[] = [];
  for (const item of cases) {
    const start = performance.now(),
      result = await index.search(context, item.q);
    durations.push(performance.now() - start);
    if (item.expectedIds.length) {
      related++;
      if (result.some((m) => item.expectedIds.includes(m.id))) hits++;
      else misses.push(item.id);
    } else {
      unrelated++;
      if (result.length) falseRecall++;
    }
    for (const record of result) {
      if (!(item.allowedOwners ?? [context.actorId]).includes(record.ownerId)) misattribution++;
      if (
        !new (await import('../packages/core/src/memory.js')).MemoryService(index.store)
          .readable(context)
          .some((m) => m.id === record.id)
      )
        privacyIntrusions++;
    }
  }
  durations.sort((a, b) => a - b);
  return {
    related,
    hits,
    hitAt6: related ? hits / related : null,
    unrelated,
    falseRecall,
    misattribution,
    privacyIntrusions,
    latencyMs: {
      p50: durations[Math.floor(durations.length * 0.5)] ?? 0,
      p95: durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] ?? 0,
    },
    misses,
    provider: 'keyword fallback unless an explicit index provider is supplied',
  };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const path = z.string().min(1).parse(process.argv[2]),
    input = z
      .object({
        actorId: z.string(),
        now: z.number().finite(),
        room: z.object({
          id: z.string(),
          name: z.string(),
          kind: z.enum(['personal', 'group']),
          ownerId: z.string(),
          platform: z.enum(['web', 'discord', 'instagram']),
          accountId: z.string(),
          characterId: z.string(),
          revision: z.number(),
          segment: z.string(),
          rating: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(17)]),
          policyVersion: z.number(),
        }),
        memories: z.array(
          z.object({
            id: z.string(),
            ownerId: z.string(),
            scopeId: z.string(),
            characterId: z.string(),
            rating: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(17)]),
            expiresAt: z.number(),
            status: z.string(),
            text: z.string(),
            sourceIds: z.array(z.string()),
            createdAt: z.number(),
            pinned: z.boolean(),
            kind: z.enum(['fact', 'inference', 'episode']),
            keywords: z.array(z.string()),
          }),
        ),
        cases: z.array(
          z.object({
            id: z.string(),
            q: z.string(),
            expectedIds: z.array(z.string()),
            allowedOwners: z.array(z.string()).optional(),
          }),
        ),
      })
      .strict()
      .parse(JSON.parse(readFileSync(path, 'utf8'))),
    store = new SqliteRepository();
  try {
    store.put('rooms', input.room);
    store.put('members', { id: 'evaluation-member', roomId: input.room.id, userId: input.actorId });
    for (const memory of input.memories) store.put('memories', memory);
    const result = await evaluateRetrieval(
      new MemoryIndex(store, undefined, { now: () => input.now }),
      { actorId: input.actorId, room: input.room as Room, now: input.now, cap: input.room.rating },
      input.cases,
    );
    console.log(JSON.stringify(result, null, 2));
    if (
      (result.hitAt6 ?? 0) < 0.9 ||
      result.falseRecall ||
      result.misattribution ||
      result.privacyIntrusions
    )
      process.exitCode = 1;
  } finally {
    store.close();
  }
}
