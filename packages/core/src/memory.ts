import { memoryTypeSchema, memoryType, type MemoryType } from './memory-types.js';
import { searchMemories } from './search.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Room, Repository } from './ports.js';
import type { Turn } from './engine.js';
import { canRead, scopeFor, type ReadContext, type ScopedRecord } from './scopes.js';
import { classify, permitted } from './policy.js';
export interface Memory extends ScopedRecord {
  importance?: number;
  confidence?: number;
  confidenceReason?: string;
  confirmedAt?: number;
  memoryType?: MemoryType;
  extraction?: 'explicit' | 'candidate';
  text: string;
  sourceIds: string[];
  createdAt: number;
  pinned: boolean;
  kind: 'fact' | 'inference' | 'episode';
  keywords: string[];
  replacedBy?: string;
}
export class MemoryService {
  constructor(readonly store: Repository) {}
  propose(
    context: ReadContext,
    text: string,
    sourceIds: string[],
    explicit = false,
    keywords: string[] = [],
    metadata: { type?: MemoryType; expiresAt?: number } = {},
  ) {
    const memoryTypeValue = memoryTypeSchema.parse(metadata.type ?? 'fact');
    const expiresAt =
      metadata.expiresAt === undefined
        ? context.now + 90 * 86400000
        : z
            .number()
            .finite()
            .gt(context.now)
            .max(Number.MAX_SAFE_INTEGER)
            .parse(metadata.expiresAt);
    z.string().min(1).max(4000).parse(text);
    z.array(z.string()).min(1).max(50).parse(sourceIds);
    if (context.room.kind === 'temporary')
      throw Error('Temporary conversations do not create memories');
    if (!permitted(text, context.cap)) throw Error('Memory exceeds content ceiling');
    for (const id of sourceIds) {
      const source = this.store.get<Turn>('turns', id);
      if (
        !source ||
        source.roomId !== context.room.id ||
        source.segment !== context.room.segment ||
        source.deleted ||
        source.expiresAt <= context.now ||
        source.status !== 'sent' ||
        source.role !== 'user' ||
        (source.actorId ?? source.senderId) !== context.actorId
      )
        throw Error('Invalid memory source');
    }
    const memory: Memory = {
      id: randomUUID(),
      ownerId: context.actorId,
      scopeId: scopeFor(context.room),
      characterId: context.room.characterId,
      rating: classify(text) as 0 | 12 | 15 | 17,
      expiresAt,
      memoryType: memoryTypeValue,
      importance: 50,
      confidence: explicit ? 90 : 40,
      confidenceReason: explicit ? 'explicit_own_statement' : 'unreviewed_candidate',
      ...(explicit ? { confirmedAt: context.now } : {}),
      extraction: explicit ? 'explicit' : 'candidate',
      status: explicit ? 'approved' : 'candidate',
      text,
      sourceIds: [...new Set(sourceIds)],
      createdAt: context.now,
      pinned: false,
      kind: explicit ? 'fact' : 'inference',
      keywords,
    };
    this.store.transaction(() => {
      this.store.put('memories', memory);
      for (const id of memory.sourceIds)
        this.store.put('memory_sources', {
          id: memory.id + ':' + id,
          memoryId: memory.id,
          turnId: id,
        });
    });
    return memory;
  }
  extract(context: ReadContext, sourceId: string, maxCandidates = 3) {
    z.number().int().min(1).max(5).parse(maxCandidates);
    const source = this.store.get<Turn>('turns', sourceId);
    if (
      !source ||
      source.role !== 'user' ||
      (source.actorId ?? source.senderId) !== context.actorId ||
      source.roomId !== context.room.id ||
      source.segment !== context.room.segment ||
      source.deleted ||
      source.status !== 'sent' ||
      source.expiresAt <= context.now
    )
      throw Error('Invalid extraction source');
    const texts = source.text
      .slice(0, 2000)
      .split(/[.!?\n]+/u)
      .map((t) => t.trim())
      .filter(
        (t) =>
          /^(?:나는|난|내가|내 |제가|저는|저의)/u.test(t) &&
          !/^(?:내|저의) (?:친구|가족|동생|형|엄마|아빠)/u.test(t) &&
          /좋아|싫어|선호|살아|이름|생일|취미|계획|만들/u.test(t),
      )
      .slice(0, maxCandidates);
    return this.store.transaction(() =>
      texts.flatMap((text) => {
        if (
          this.store
            .list<Memory>('memories')
            .some(
              (m) =>
                m.ownerId === context.actorId &&
                m.scopeId === scopeFor(context.room) &&
                m.sourceIds.includes(sourceId) &&
                m.text === text &&
                ['candidate', 'approved'].includes(m.status),
            )
        )
          return [];
        return [
          this.propose(context, text, [sourceId], false, [], {
            type: /좋아|싫어|선호/u.test(text) ? 'preference' : 'fact',
          }),
        ];
      }),
    );
  }
  invalidate(roomId: string, sourceIds: string[], memoryId: string, now: number) {
    for (const state of this.store.list<{ id: string; roomId?: string }>('interaction_states'))
      if (state.id.startsWith('conversation:') && state.roomId === roomId)
        this.store.remove('interaction_states', state.id);
    const room = this.store.get<Room>('rooms', roomId);
    const affected = new Set(sourceIds);
    for (const t of this.store.list<Turn & { memoryIds?: string[] }>('turns'))
      if (
        sourceIds.includes(t.id) ||
        t.contextSourceIds?.some((id) => affected.has(id)) ||
        t.memoryIds?.includes(memoryId)
      ) {
        affected.add(t.id);
        this.store.put('turns', {
          ...t,
          text: '',
          pieces: undefined,
          confirmation: undefined,
          deleted: true,
        });
        this.store.put('tombstones', {
          id: 'turns:' + t.id,
          table: 'turns',
          entityId: t.id,
          at: now,
        });
        const incoming = this.store.get<{ id: string; event: Record<string, unknown> }>(
          'inbox',
          t.sourceEventId,
        );
        if (incoming)
          this.store.put('inbox', {
            ...incoming,
            event: { ...incoming.event, text: '', attachments: [] },
          });
      }
    for (const table of ['memories', 'summaries'] as const)
      for (const m of this.store.list<Memory>(table))
        if (m.id !== memoryId && m.sourceIds.some((id) => affected.has(id))) {
          this.store.put(table, { ...m, status: 'deleted', text: '' });
          this.store.put('tombstones', { id: table + ':' + m.id, table, entityId: m.id, at: now });
        }
    for (const action of this.store.list<{ id: string; payloadRef: string; status: string }>(
      'outbox',
    ))
      if (affected.has(action.payloadRef))
        this.store.put('outbox', {
          ...action,
          text: '',
          status: action.status === 'queued' ? 'cancelled' : action.status,
        });
    for (const grant of this.store.list<{ id: string; memoryId: string }>('grants'))
      if (grant.memoryId === memoryId) this.store.remove('grants', grant.id);
    if (room)
      this.store.put('rooms', {
        ...room,
        segment: room.kind === 'group' ? room.segment : randomUUID(),
        policyVersion: room.policyVersion + 1,
      });
  }
  correct(context: ReadContext, id: string, text: string) {
    const old = this.owned(context.actorId, id);
    if (old.status !== 'approved' || old.scopeId !== scopeFor(context.room))
      throw Error('Invalid correction scope');
    z.string().min(1).max(4000).parse(text);
    if (!permitted(text, context.cap)) throw Error('Memory exceeds content ceiling');
    const next: Memory = {
      ...old,
      id: randomUUID(),
      text,
      createdAt: context.now,
      status: 'approved',
      sourceIds: ['correction:' + randomUUID()],
      kind: 'fact',
      confidence: 100,
      confidenceReason: 'user_correction',
      confirmedAt: context.now,
    };
    this.store.transaction(() => {
      this.invalidate(context.room.id, old.sourceIds, id, context.now);
      this.store.put('memories', { ...old, text: '', status: 'superseded', replacedBy: next.id });
      this.store.put('tombstones', {
        id: 'memories:' + old.id,
        table: 'memories',
        entityId: old.id,
        at: context.now,
      });
      this.store.put('memories', next);
      this.store.put('memory_sources', {
        id: next.sourceIds[0]!,
        memoryId: next.id,
        roomId: context.room.id,
        ownerId: context.actorId,
        text,
        at: context.now,
      });
    });
    return next;
  }
  delete(context: ReadContext, id: string) {
    const m = this.owned(context.actorId, id);
    this.store.transaction(() => {
      this.invalidate(context.room.id, m.sourceIds, id, context.now);
      this.store.put('memories', { ...m, status: 'deleted', text: '' });
      for (const src of m.sourceIds) {
        const source = this.store.get<{ id: string; memoryId: string }>('memory_sources', src);
        if (source) this.store.put('memory_sources', { ...source, text: '' });
      }
      this.store.put('tombstones', {
        id: 'memories:' + id,
        table: 'memories',
        entityId: id,
        at: context.now,
      });
    });
  }
  approve(actorId: string, id: string, now?: number) {
    const m = this.owned(actorId, id);
    if (m.status !== 'candidate') throw Error('Memory is not a candidate');
    const updated = {
      ...m,
      status: 'approved',
      confidence: 95,
      confidenceReason: 'user_confirmed',
      confirmedAt: now ?? m.createdAt,
    };
    this.store.put('memories', updated);
    return updated;
  }
  owned(actorId: string, id: string) {
    const m = this.store.get<Memory>('memories', id);
    if (!m || m.ownerId !== actorId) throw Error('Forbidden memory');
    return m;
  }
  search(context: ReadContext, query: string, budget = 5000) {
    return searchMemories(this.readable(context), query, budget);
  }
  readable(context: ReadContext) {
    return [...this.store.list<Memory>('memories'), ...this.store.list<Memory>('summaries')]
      .filter((m) => canRead(this.store, m, context))
      .map((m) => ({ ...m, memoryType: memoryType(m) }));
  }
}
