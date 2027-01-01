import { answerContext } from './answer-context.js';
import { MemoryService } from './memory.js';
import { isMember } from './scopes.js';
import { z } from 'zod';
import { randomUUID, createHash } from 'node:crypto';
import type { Repository, Member } from './ports.js';
import type { ReadContext } from './scopes.js';
import { scopeFor } from './scopes.js';
import type { Turn } from './engine.js';
import type { Memory } from './memory.js';
export interface Summary extends Memory {
  summaryType: 'dialogue' | 'joint';
  participants: string[];
  approvals: string[];
  episodeType?: 'event' | 'agreement' | 'dialogue';
  replaces?: string;
  segment?: string;
  rangeKey?: string;
  sourceFingerprint?: string;
  sourceSpeakers?: { sourceId: string; actorId: string; role: string }[];
  invalidationReason?: string;
}
export const summarySourceFingerprint = (sources: Turn[]) =>
  createHash('sha256')
    .update(JSON.stringify(sources.map((t) => [t.id, t.actorId ?? t.senderId, t.role, t.text])))
    .digest('hex');
export class SummaryService {
  constructor(readonly store: Repository) {}
  consider(context: ReadContext) {
    return this.refresh(context)[0];
  }
  refresh(context: ReadContext, includeIncomplete = false) {
    if (context.room.kind === 'temporary') return [];
    const all = answerContext(this.store, this.store.list<Turn>('turns'))
        .filter(
          (t) =>
            t.roomId === context.room.id &&
            t.segment === context.room.segment &&
            !t.deleted &&
            t.status === 'sent' &&
            t.expiresAt > context.now &&
            t.rating <= context.cap,
        )
        .sort((a, b) => a.sequence - b.sequence),
      groups = new Map<string, Turn[]>();
    const key = (bucket: number) =>
      JSON.stringify([context.room.id, context.room.characterId, context.room.segment, bucket]);
    for (const turn of all) {
      const id = key(Math.max(0, Math.floor((turn.sequence - 2) / 20)));
      groups.set(id, [...(groups.get(id) ?? []), turn]);
    }
    const old = this.store
      .list<Summary>('summaries')
      .filter(
        (s) =>
          s.scopeId === scopeFor(context.room) && s.segment === context.room.segment && s.rangeKey,
      );
    for (const s of old) if (!groups.has(s.rangeKey!)) groups.set(s.rangeKey!, []);
    const result: Summary[] = [];
    for (const [rangeKey, sources] of groups) {
      const previous = old.filter((s) => s.rangeKey === rangeKey).at(-1);
      if (sources.length < 20 && !previous && !includeIncomplete) continue;
      const fingerprint = summarySourceFingerprint(sources);
      if (
        (previous?.sourceFingerprint === fingerprint && previous.status !== 'failed') ||
        previous?.status === 'cancelled' ||
        (previous?.status === 'deleted' && previous.invalidationReason !== 'source_changed')
      )
        continue;
      if (!sources.length) {
        if (previous) this.store.put('summaries', { ...previous, status: 'deleted', text: '' });
        continue;
      }
      this.store.transaction(() => {
        if (previous) {
          new MemoryService(this.store).invalidate(context.room.id, [], previous.id, context.now, {
            preserveSegment: true,
          });
          this.store.put('summaries', { ...previous, status: 'superseded', text: '' });
        }
        const summary = this.propose(
          context,
          sources.map((t) => t.id),
        );
        const next = {
          ...summary,
          segment: context.room.segment,
          rangeKey,
          sourceFingerprint: fingerprint,
          sourceSpeakers: sources.map((t) => ({
            sourceId: t.id,
            actorId: t.actorId ?? t.senderId,
            role: t.role,
          })),
        };
        this.store.put('summaries', next);
        result.push(next);
      });
    }
    return result;
  }
  propose(
    context: ReadContext,
    sourceIds: string[],
    options: { type?: 'event' | 'agreement' | 'dialogue'; replaces?: string } = {},
  ) {
    if (!isMember(this.store, context.room.id, context.actorId))
      throw Error('Forbidden summary scope');
    const type = z
      .enum(['event', 'agreement', 'dialogue'])
      .parse(options.type ?? (context.room.kind === 'group' ? 'event' : 'dialogue'));
    if (options.replaces) {
      const old = this.store.get<Summary>('summaries', options.replaces);
      if (
        !old ||
        old.scopeId !== scopeFor(context.room) ||
        !old.participants.includes(context.actorId)
      )
        throw Error('Invalid replaced summary');
    }
    if (context.room.kind === 'temporary' || !sourceIds.length)
      throw Error('Invalid summary scope');
    const sources = sourceIds.map((id) => this.store.get<Turn>('turns', id));
    if (
      sources.some(
        (t) =>
          !t ||
          t.deleted ||
          t.status !== 'sent' ||
          t.roomId !== context.room.id ||
          t.segment !== context.room.segment ||
          t.expiresAt <= context.now ||
          t.rating > context.cap,
      )
    )
      throw Error('Invalid summary source');
    const participants =
      context.room.kind === 'group'
        ? this.store
            .list<Member>('members')
            .filter((m) => m.roomId === context.room.id)
            .map((m) => m.userId)
        : [context.actorId];
    const summary: Summary = {
      id: randomUUID(),
      ownerId: context.actorId,
      scopeId: scopeFor(context.room),
      characterId: context.room.characterId,
      rating: context.cap,
      expiresAt: context.now + 30 * 86400000,
      status: 'candidate',
      text: sources
        .map((t) => `${t!.role ?? 'user'} ${t!.actorId ?? t!.senderId}: ${t!.text}`)
        .join('\n')
        .slice(0, 4000),
      sourceIds,
      createdAt: context.now,
      pinned: false,
      kind: 'episode',
      memoryType: context.room.kind === 'group' ? 'joint' : 'conversation',
      keywords: [],
      segment: context.room.segment,
      summaryType: context.room.kind === 'group' ? 'joint' : 'dialogue',
      participants: [...new Set(participants)],
      approvals: [],
      episodeType: type,
      ...(options.replaces ? { replaces: options.replaces } : {}),
    };
    this.store.put('summaries', summary);
    return summary;
  }
  withdraw(id: string, actorId: string, now: number, cancel = false) {
    const s = this.store.get<Summary>('summaries', id),
      roomId = s ? JSON.parse(s.scopeId)[2] : undefined;
    if (
      !s ||
      !s.participants.includes(actorId) ||
      !isMember(this.store, roomId, actorId) ||
      !['candidate', 'approved'].includes(s.status)
    )
      throw Error('Forbidden summary withdrawal');
    return this.store.transaction(() => {
      new MemoryService(this.store).invalidate(roomId, [], s.id, now);
      const next = {
        ...s,
        approvals: s.approvals.filter((a) => a !== actorId),
        status: cancel ? 'cancelled' : 'candidate',
      };
      this.store.put('summaries', next);
      return next;
    });
  }
  approve(id: string, actorId: string, now?: number) {
    const s = this.store.get<Summary>('summaries', id);
    if (
      !s ||
      !s.participants.includes(actorId) ||
      !isMember(this.store, JSON.parse(s.scopeId)[2], actorId) ||
      (now !== undefined && s.expiresAt <= now) ||
      s.status !== 'candidate'
    )
      throw Error('Forbidden summary approval');
    const approvals = [...new Set([...s.approvals, actorId])];
    const next = {
      ...s,
      approvals,
      status: s.participants.every((p) => approvals.includes(p)) ? 'approved' : 'candidate',
    };
    if (next.status === 'approved' && s.replaces) {
      const old = this.store.get<Summary>('summaries', s.replaces);
      if (old) {
        new MemoryService(this.store).invalidate(
          JSON.parse(s.scopeId)[2],
          [],
          old.id,
          now ?? s.createdAt,
        );
        this.store.put('summaries', { ...old, status: 'superseded' });
      }
    }
    this.store.put('summaries', next);
    return next;
  }
}
