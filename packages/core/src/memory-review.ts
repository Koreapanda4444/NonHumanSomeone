import { z } from 'zod';
import type { Repository } from './ports.js';
import type { ReadContext, MemoryGrant } from './scopes.js';
import { canRead, scopeFor, isMember } from './scopes.js';
import { MemoryService, type Memory } from './memory.js';
import { memoryType, memoryEvidence, type MemoryType } from './memory-types.js';
import { keywordScore } from './search.js';
export class MemoryReview {
  constructor(readonly store: Repository) {}
  list(
    context: ReadContext,
    options: {
      page?: number;
      pageSize?: number;
      status?: string;
      type?: MemoryType;
      q?: string;
    } = {},
  ) {
    if (!isMember(this.store, context.room.id, context.actorId)) throw Error('Forbidden review');
    const page = z
        .number()
        .int()
        .min(1)
        .parse(options.page ?? 1),
      pageSize = z
        .number()
        .int()
        .min(1)
        .max(50)
        .parse(options.pageSize ?? 20);
    const all = this.store
      .list<Memory>('memories')
      .filter(
        (m) =>
          m.scopeId === scopeFor(context.room) &&
          m.characterId === context.room.characterId &&
          m.rating <= context.cap &&
          m.expiresAt > context.now &&
          !['deleted', 'merged', 'superseded'].includes(m.status) &&
          (m.ownerId === context.actorId || canRead(this.store, m, context)),
      )
      .filter(
        (m) =>
          (!options.status || options.status === 'all' || m.status === options.status) &&
          (!options.type || memoryType(m) === options.type) &&
          (!options.q || keywordScore(m, options.q) > 0),
      )
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.createdAt - a.createdAt ||
          a.id.localeCompare(b.id),
      );
    return {
      page,
      pageSize,
      total: all.length,
      items: all.slice((page - 1) * pageSize, page * pageSize).map((m) => ({
        ...m,
        memoryType: memoryType(m),
        evidence: memoryEvidence(m, context.now),
        grants:
          m.ownerId === context.actorId
            ? this.store
                .list<MemoryGrant>('grants')
                .filter((g) => g.memoryId === m.id && g.ownerId === context.actorId)
            : [],
      })),
    };
  }
  batch(
    context: ReadContext,
    input: {
      ids: string[];
      action: 'approve' | 'pin' | 'unpin' | 'expire' | 'delete';
      expiresAt?: number;
    },
  ) {
    z.array(z.string()).min(1).max(50).parse(input.ids);
    if (
      new Set(input.ids).size !== input.ids.length ||
      !isMember(this.store, context.room.id, context.actorId)
    )
      throw Error('Invalid batch');
    const service = new MemoryService(this.store),
      records = input.ids.map((id) => service.owned(context.actorId, id));
    if (
      records.some(
        (m) =>
          m.scopeId !== scopeFor(context.room) ||
          m.characterId !== context.room.characterId ||
          m.status === 'deleted' ||
          (input.action !== 'delete' && (m.rating > context.cap || m.expiresAt <= context.now)),
      )
    )
      throw Error('Invalid batch scope');
    if (input.action === 'approve' && records.some((m) => m.status !== 'candidate'))
      throw Error('All selected memories must be candidates');
    if (input.action === 'expire')
      z.number().finite().min(context.now).max(Number.MAX_SAFE_INTEGER).parse(input.expiresAt);
    return this.store.transaction(() =>
      records.map((memory) => {
        if (input.action === 'delete') {
          service.delete(context, memory.id);
          return { id: memory.id, status: 'deleted' };
        }
        if (input.action === 'approve')
          return service.approve(context.actorId, memory.id, context.now);
        const next = {
          ...memory,
          ...(input.action === 'expire'
            ? { expiresAt: input.expiresAt!, pinned: false }
            : {
                pinned: input.action === 'pin',
                expiresAt:
                  input.action === 'pin' ? Number.MAX_SAFE_INTEGER : context.now + 90 * 86400000,
              }),
        };
        this.store.put('memories', next);
        if (input.action === 'expire') this.store.remove('settings', 'memory-vector:' + memory.id);
        return next;
      }),
    );
  }
}
