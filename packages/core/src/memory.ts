import { memoryTypeSchema, memoryType, type MemoryType } from './memory-types.js';
import { searchMemories, terms } from './search.js';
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
  eventAt?: number;
  memoryType?: MemoryType;
  extraction?: 'explicit' | 'candidate';
  text: string;
  sourceIds: string[];
  createdAt: number;
  pinned: boolean;
  kind: 'fact' | 'inference' | 'episode';
  keywords: string[];
  replacedBy?: string;
  mergedInto?: string;
  mergedFrom?: { id: string; status: string }[];
}
export class MemoryService {
  constructor(readonly store: Repository) {}
  propose(
    context: ReadContext,
    text: string,
    sourceIds: string[],
    explicit = false,
    keywords: string[] = [],
    metadata: { type?: MemoryType; expiresAt?: number; eventAt?: number } = {},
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
      ...(metadata.eventAt === undefined
        ? {}
        : {
            eventAt: z
              .number()
              .finite()
              .min(-8640000000000000)
              .max(8640000000000000)
              .parse(metadata.eventAt),
          }),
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
  invalidate(
    roomId: string,
    sourceIds: string[],
    memoryId: string,
    now: number,
    options: { preserveSegment?: boolean; preserveTurnIds?: string[] } = {},
  ) {
    this.store.remove('settings', 'memory-vector:' + memoryId);
    const original =
        this.store.get<Memory>('memories', memoryId) ??
        this.store.get<Memory>('summaries', memoryId),
      actors = new Set<string>(original ? [original.ownerId] : []);
    for (const t of this.store.list<Turn>('turns'))
      if (sourceIds.includes(t.id) && t.role === 'user') actors.add(t.actorId ?? t.senderId);
    for (const row of this.store.list<{ id: string; roomId?: string; actorId?: string }>(
      'settings',
    ))
      if (
        row.id.startsWith('actor-interaction') &&
        row.roomId === roomId &&
        row.actorId &&
        actors.has(row.actorId)
      )
        this.store.remove('settings', row.id);
    for (const state of this.store.list<{ id: string; roomId?: string }>('interaction_states'))
      if (state.id.startsWith('conversation:') && state.roomId === roomId)
        this.store.remove('interaction_states', state.id);
    const room = this.store.get<Room>('rooms', roomId);
    const affected = new Set(sourceIds),
      turns = this.store.list<Turn>('turns'),
      preserved = new Set(options.preserveTurnIds ?? []);
    // Compute the closure before redaction: row order is not a dependency order.
    for (let changed = true; changed;) {
      changed = false;
      for (const turn of turns) {
        if (preserved.has(turn.id) || affected.has(turn.id)) continue;
        if (
          turn.contextSourceIds?.some((id) => affected.has(id)) ||
          (turn.regeneratedFrom && affected.has(turn.regeneratedFrom)) ||
          turn.memoryIds?.includes(memoryId)
        ) {
          affected.add(turn.id);
          changed = true;
        }
      }
    }
    for (const t of turns)
      if (affected.has(t.id) && !preserved.has(t.id)) {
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
        for (const key of [t.sourceEventId, 'instagram-webhook:' + t.sourceEventId]) {
          const incoming = this.store.get<{ id: string; event: Record<string, unknown> }>(
            'inbox',
            key,
          );
          if (incoming)
            this.store.put('inbox', {
              ...incoming,
              remoteAttachments: undefined,
              commandResult: undefined,
              event: {
                ...incoming.event,
                text: '',
                attachments: [],
                attachmentIssues: undefined,
                conversation: undefined,
              },
            });
        }
      }
    for (const table of ['memories', 'summaries'] as const)
      for (const m of this.store.list<Memory>(table))
        if (m.id !== memoryId && m.sourceIds.some((id) => affected.has(id))) {
          this.store.put(table, {
            ...m,
            status: 'deleted',
            text: '',
            ...(table === 'summaries' ? { invalidationReason: 'source_changed' } : {}),
          });
          this.store.remove('settings', 'memory-vector:' + m.id);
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
        segment: room.kind === 'group' || options.preserveSegment ? room.segment : randomUUID(),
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
      mergedFrom: undefined,
      mergedInto: undefined,
      kind: 'fact',
      memoryType: 'correction',
      validFrom: context.now,
      validUntil: undefined,
      needsConfirmation: false,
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
  revise(
    context: ReadContext,
    id: string,
    input: { operation: 'replace' | 'cancel' | 'recheck'; text?: string; validFrom?: number },
  ) {
    const old = this.owned(context.actorId, id);
    if (old.scopeId !== scopeFor(context.room) || old.status !== 'approved')
      throw Error('Invalid revision scope');
    if (input.operation !== 'replace')
      return this.store.transaction(() => {
        this.invalidate(context.room.id, old.sourceIds, id, context.now);
        const next = {
          ...old,
          status: input.operation === 'cancel' ? 'cancelled' : 'recheck',
          needsConfirmation: input.operation === 'recheck',
          validUntil: context.now,
        };
        this.store.put('memories', next);
        return next;
      });
    const text = z.string().min(1).max(4000).parse(input.text),
      at = z
        .number()
        .finite()
        .parse(input.validFrom ?? context.now);
    if (!permitted(text, context.cap)) throw Error('Memory exceeds content ceiling');
    if (at <= context.now) return this.correct(context, id, text);
    return this.store.transaction(() => {
      const sourceId = 'correction:' + randomUUID(),
        next: Memory = {
          ...old,
          id: randomUUID(),
          text,
          sourceIds: [sourceId],
          mergedFrom: undefined,
          mergedInto: undefined,
          createdAt: context.now,
          validFrom: at,
          validUntil: undefined,
          confirmedAt: context.now,
          needsConfirmation: false,
          confidence: 100,
          confidenceReason: 'dated_user_correction',
          memoryType: 'correction',
          replacedBy: undefined,
        };
      this.store.put('memories', { ...old, validUntil: at, replacedBy: next.id });
      this.store.put('memories', next);
      this.store.put('memory_sources', {
        id: sourceId,
        memoryId: next.id,
        roomId: context.room.id,
        ownerId: context.actorId,
        text,
        at: context.now,
      });
      this.invalidate(context.room.id, [], id, context.now);
      return next;
    });
  }
  excludedSources(context: ReadContext) {
    return new Set(
      this.store
        .list<Memory>('memories')
        .filter(
          (m) =>
            m.scopeId === scopeFor(context.room) &&
            m.characterId === context.room.characterId &&
            (['cancelled', 'recheck', 'superseded', 'deleted'].includes(m.status) ||
              (m.validUntil ?? Infinity) <= context.now),
        )
        .flatMap((m) => m.sourceIds),
    );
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
  duplicates(context: ReadContext, id: string) {
    const memory = this.owned(context.actorId, id);
    if (memory.scopeId !== scopeFor(context.room)) throw Error('Invalid merge scope');
    const query = terms(memory.text);
    return this.store
      .list<Memory>('memories')
      .filter(
        (m) =>
          m.id !== id &&
          m.ownerId === context.actorId &&
          m.scopeId === memory.scopeId &&
          m.characterId === memory.characterId &&
          m.expiresAt > context.now &&
          ['approved', 'candidate'].includes(m.status),
      )
      .map((m) => {
        const target = terms(m.text),
          shared = [...query].filter((t) => target.has(t)).length,
          similarity = shared / Math.max(1, new Set([...query, ...target]).size);
        return { memory: m, similarity };
      })
      .filter((row) => row.similarity >= 0.6)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 10);
  }
  merge(context: ReadContext, ids: string[], primaryId: string) {
    z.array(z.string()).min(2).max(10).parse(ids);
    if (new Set(ids).size !== ids.length || !ids.includes(primaryId))
      throw Error('Invalid merge selection');
    const originals = ids.map((id) => this.owned(context.actorId, id));
    if (
      originals.some(
        (m) =>
          m.scopeId !== scopeFor(context.room) ||
          m.characterId !== context.room.characterId ||
          m.expiresAt <= context.now ||
          !['approved', 'candidate'].includes(m.status),
      )
    )
      throw Error('Invalid merge scope');
    const primary = originals.find((m) => m.id === primaryId)!;
    const merged: Memory = {
      ...primary,
      id: randomUUID(),
      sourceIds: [...new Set(originals.flatMap((m) => m.sourceIds))],
      createdAt: context.now,
      expiresAt: Math.min(...originals.map((m) => m.expiresAt)),
      status: originals.every((m) => m.status === 'approved') ? 'approved' : 'candidate',
      mergedFrom: originals.map((m) => ({ id: m.id, status: m.status })),
      mergedInto: undefined,
    };
    return this.store.transaction(() => {
      this.store.put('memories', merged);
      for (const old of originals) this.invalidate(context.room.id, [], old.id, context.now);
      for (const old of originals)
        this.store.put('memories', { ...old, status: 'merged', mergedInto: merged.id });
      return merged;
    });
  }
  unmerge(context: ReadContext, id: string) {
    const merged = this.owned(context.actorId, id);
    if (
      merged.scopeId !== scopeFor(context.room) ||
      !merged.mergedFrom ||
      Boolean(merged.replacedBy) ||
      !['approved', 'candidate'].includes(merged.status)
    )
      throw Error('Invalid merge reversal');
    const originals = merged.mergedFrom.map((ref) => ({
      ref,
      memory: this.owned(context.actorId, ref.id),
    }));
    if (originals.some(({ memory }) => memory.status !== 'merged' || memory.mergedInto !== id))
      throw Error('Source changed; cannot undo merge');
    return this.store.transaction(() => {
      this.invalidate(context.room.id, [], id, context.now);
      this.store.put('memories', { ...merged, status: 'deleted', text: '' });
      for (const { ref, memory } of originals)
        this.store.put('memories', { ...memory, status: ref.status, mergedInto: undefined });
      return originals.map(({ memory, ref }) => ({
        ...memory,
        status: ref.status,
        mergedInto: undefined,
      }));
    });
  }
  search(context: ReadContext, query: string, budget = 5000) {
    return searchMemories(this.readable(context), query, budget, context.now);
  }
  readable(context: ReadContext) {
    return [...this.store.list<Memory>('memories'), ...this.store.list<Memory>('summaries')]
      .filter((m) => canRead(this.store, m, context))
      .map((m) => ({ ...m, memoryType: memoryType(m) }));
  }
}
