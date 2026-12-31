import { randomUUID } from 'node:crypto';
import type { Repository } from './ports.js';
import type { Decision } from './types.js';
interface Diagnostic {
  id: string;
  roomId: string;
  at: number;
  behavior: string;
  reasonCode: string;
  classificationCalled: boolean;
  generationCalled: boolean;
}
export class ParticipationDiagnostics {
  constructor(readonly store: Repository) {}
  prune(now: number) {
    for (const r of this.store.list<Diagnostic>('settings'))
      if (r.id.startsWith('participation-decision:') && r.at <= now - 86400000)
        this.store.remove('settings', r.id);
  }
  recent(now: number, roomId?: string) {
    this.prune(now);
    return this.store
      .list<Diagnostic>('settings')
      .filter((r) => r.id.startsWith('participation-decision:') && (!roomId || r.roomId === roomId))
      .sort((a, b) => b.at - a.at)
      .slice(0, 100);
  }
  record(roomId: string, now: number, decision: Decision) {
    this.prune(now);
    const id = 'participation-decision:' + randomUUID();
    this.store.put<Diagnostic>('settings', {
      id,
      roomId,
      at: now,
      behavior: decision.behavior ?? decision.action.toUpperCase(),
      reasonCode: /^[a-z_]{1,80}$/.test(decision.reasonCode)
        ? decision.reasonCode
        : 'external_decision',
      classificationCalled: decision.classificationCalled === true,
      generationCalled: false,
    });
    const older = this.store
      .list<Diagnostic>('settings')
      .filter((r) => r.id.startsWith('participation-decision:') && r.roomId === roomId)
      .sort((a, b) => a.at - b.at)
      .slice(0, -100);
    for (const row of older) this.store.remove('settings', row.id);
    return id;
  }
  generated(id: string) {
    const row = this.store.get<Diagnostic>('settings', id);
    if (row) this.store.put('settings', { ...row, generationCalled: true });
  }
}
