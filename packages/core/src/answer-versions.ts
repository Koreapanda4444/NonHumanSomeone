import { answerGroup, activeAnswerId } from './answer-context.js';
import { MemoryService } from './memory.js';
import { isMember } from './scopes.js';
import type { Repository, Room } from './ports.js';
import type { Turn } from './engine.js';
export class AnswerVersions {
  constructor(
    private store: Repository,
    private now = () => Date.now(),
  ) {}
  list(room: Room, turn: Turn, cap: number) {
    const groupId = answerGroup(this.store, turn),
      activeId = activeAnswerId(this.store, groupId);
    return {
      groupId,
      activeId,
      versions: this.store
        .list<Turn>('turns')
        .filter(
          (t) =>
            t.roomId === room.id &&
            t.role === 'assistant' &&
            !t.deleted &&
            t.expiresAt > this.now() &&
            t.rating <= cap &&
            answerGroup(this.store, t) === groupId,
        )
        .sort((a, b) => a.sequence - b.sequence)
        .map((t) => ({
          id: t.id,
          text: t.status === 'sent' ? t.text : '',
          status: t.status,
          at: t.at,
          active: t.id === activeId,
        })),
    };
  }
  activate(room: Room, actorId: string, turn: Turn, cap: number) {
    if (!isMember(this.store, room.id, actorId)) throw Error('Room not found');
    if (
      turn.roomId !== room.id ||
      turn.role !== 'assistant' ||
      turn.deleted ||
      turn.expiresAt <= this.now() ||
      turn.rating > cap ||
      turn.status !== 'sent' ||
      turn.segment !== room.segment
    )
      throw Error('Unavailable answer version');
    const groupId = answerGroup(this.store, turn),
      root = this.store.get<Turn>('turns', groupId),
      source = root ? this.store.get<Turn>('turns', root.sourceEventId + ':user') : undefined;
    if (!source || source.deleted || (source.actorId ?? source.senderId) !== actorId)
      throw Error('Only your own answer version can be selected');
    const id = 'answer-active:' + groupId,
      old = this.store.get<{ id: string; activeId: string }>('settings', id);
    if (old?.activeId === turn.id) return this.list(room, turn, cap);
    this.store.transaction(() => {
      const versions = this.store
          .list<Turn>('turns')
          .filter(
            (t) =>
              t.roomId === room.id &&
              t.role === 'assistant' &&
              answerGroup(this.store, t) === groupId,
          ),
        inactive = versions.filter((t) => t.id !== turn.id).map((t) => t.id);
      const sessions = this.store
        .list<{
          id: string;
          roomId?: string;
          actorId?: string;
          lastHumanAt?: number;
          expectsAnswer?: boolean;
        }>('interaction_states')
        .filter((s) => s.id.startsWith('conversation:') && s.roomId === room.id);
      if (inactive.length)
        new MemoryService(this.store).invalidate(
          room.id,
          inactive,
          'answer-selection:' + groupId,
          this.now(),
          {
            preserveSegment: true,
            preserveTurnIds: versions.flatMap((t) => [t.id, t.sourceEventId + ':user']),
          },
        );
      const nextRoom = this.store.get<Room>('rooms', room.id) ?? room;
      for (const session of sessions)
        this.store.put('interaction_states', {
          ...session,
          policyVersion: nextRoom.policyVersion,
          expectsAnswer:
            session.actorId === actorId && session.lastHumanAt === source.at
              ? /[?？]\s*$/u.test(turn.text)
              : false,
        });
      this.store.put('settings', {
        id,
        roomId: room.id,
        groupId,
        activeId: turn.id,
        actorId,
        at: this.now(),
      });
    });
    return this.list(room, turn, cap);
  }
}
