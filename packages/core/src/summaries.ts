import { randomUUID } from 'node:crypto';
import type { Repository, Member } from './ports.js';
import type { ReadContext } from './scopes.js';
import { scopeFor } from './scopes.js';
import type { Turn } from './engine.js';
import type { Memory } from './memory.js';
export interface Summary extends Memory {
  summaryType: 'dialogue' | 'joint';
  participants: string[];
  approvals: string[];
}
export class SummaryService {
  constructor(readonly store: Repository) {}
  consider(context: ReadContext) {
    if (context.room.kind === 'temporary') return;
    const valid = this.store
      .list<Turn>('turns')
      .filter(
        (t) =>
          t.roomId === context.room.id &&
          t.segment === context.room.segment &&
          !t.deleted &&
          t.status === 'sent' &&
          t.expiresAt > context.now &&
          t.rating <= context.cap,
      )
      .sort((a, b) => a.sequence - b.sequence);
    if (valid.length < 20 || valid.length % 20 !== 0) return;
    const sources = valid.slice(-20);
    if (
      this.store.list<Summary>('summaries').some((s) => s.sourceIds.at(-1) === sources.at(-1)?.id)
    )
      return;
    return this.propose(
      context,
      sources.map((s) => s.id),
    );
  }
  propose(context: ReadContext, sourceIds: string[]) {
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
        .map((t) => `${t!.senderId}: ${t!.text}`)
        .join('\n')
        .slice(0, 4000),
      sourceIds,
      createdAt: context.now,
      pinned: false,
      kind: 'episode',
      keywords: [],
      summaryType: context.room.kind === 'group' ? 'joint' : 'dialogue',
      participants: [...new Set(participants)],
      approvals: [],
    };
    this.store.put('summaries', summary);
    return summary;
  }
  approve(id: string, actorId: string) {
    const s = this.store.get<Summary>('summaries', id);
    if (!s || !s.participants.includes(actorId) || s.status !== 'candidate')
      throw Error('Forbidden summary approval');
    const approvals = [...new Set([...s.approvals, actorId])];
    const next = {
      ...s,
      approvals,
      status: s.participants.every((p) => approvals.includes(p)) ? 'approved' : 'candidate',
    };
    this.store.put('summaries', next);
    return next;
  }
}
