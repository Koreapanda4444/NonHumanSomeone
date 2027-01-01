import { isMember } from './scopes.js';
import { ConversationSessions } from './conversation-sessions.js';
import { z } from 'zod';
import type { Repository, Room } from './ports.js';
export const participationTargetsSchema = z
  .object({
    mode: z.enum(['all', 'selected']),
    actorIds: z.array(z.string().min(1).max(1000)).max(200),
  })
  .strict()
  .refine((v) => new Set(v.actorIds).size === v.actorIds.length, 'Duplicate actor');
export type ParticipationScope = 'global' | 'guild' | 'room';
interface Preference {
  id: string;
  actorId: string;
  scope: ParticipationScope;
  scopeId: string;
  automatic: boolean;
}
export class ParticipationPreferences {
  constructor(readonly store: Repository) {}
  private actors(actorId: string) {
    const identity = this.store.get<{ id: string; userId: string; active: boolean }>(
      'identities',
      actorId,
    );
    if (identity?.active) actorId = identity.userId;
    return [
      ...new Set([
        actorId,
        ...this.store
          .list<{ id: string; userId: string; active: boolean }>('identities')
          .filter((identity) => identity.active && identity.userId === actorId)
          .map((identity) => identity.id),
      ]),
    ];
  }
  scopeId(room: Room, scope: ParticipationScope) {
    if (scope === 'global') return 'all';
    if (scope === 'guild') {
      if (!room.guildId) throw Error('Guild scope unavailable');
      return JSON.stringify([room.platform, room.accountId, room.guildId]);
    }
    return room.id;
  }
  private id(actorId: string, scope: ParticipationScope, scopeId: string) {
    return 'participation-personal:' + JSON.stringify([actorId, scope, scopeId]);
  }
  targets(room: Room) {
    const own = this.store.get<{ id: string; value: unknown }>(
        'settings',
        'participation-targets:' + room.id,
      ),
      parentId = room.threadId
        ? JSON.stringify([room.platform, room.accountId, room.externalRoomId, ''])
        : undefined,
      parent = parentId
        ? this.store.get<{ id: string; value: unknown }>(
            'settings',
            'participation-targets:' + parentId,
          )
        : undefined;
    const current = participationTargetsSchema.parse(
        own?.value ?? parent?.value ?? { mode: 'all', actorIds: [] },
      ),
      parentValue = parent ? participationTargetsSchema.parse(parent.value) : undefined;
    if (own && parentValue?.mode === 'selected')
      return {
        mode: 'selected' as const,
        actorIds:
          current.mode === 'all'
            ? parentValue.actorIds
            : current.actorIds.filter((id) =>
                this.actors(id).some((actor) => parentValue.actorIds.includes(actor)),
              ),
        source: 'room+parent',
      };
    return { ...current, source: own ? 'room' : parent ? 'parent' : 'default' };
  }
  setTargets(room: Room, value: unknown | null) {
    const targets = value === null ? null : participationTargetsSchema.parse(value);
    if (
      targets?.mode === 'selected' &&
      targets.actorIds.some((id) => !isMember(this.store, room.id, id))
    )
      throw Error('Selected actor is not a room member');
    return this.store.transaction(() => {
      const id = 'participation-targets:' + room.id;
      if (targets) this.store.put('settings', { id, roomId: room.id, value: targets });
      else this.store.remove('settings', id);
      for (const candidate of this.store.list<Room>('rooms'))
        if (
          candidate.id === room.id ||
          (!room.threadId &&
            room.externalRoomId &&
            candidate.threadId &&
            candidate.platform === room.platform &&
            candidate.accountId === room.accountId &&
            candidate.externalRoomId === room.externalRoomId)
        ) {
          this.store.put('rooms', { ...candidate, policyVersion: candidate.policyVersion + 1 });
          new ConversationSessions(this.store).clearRoom(candidate.id);
        }
      return this.targets(room);
    });
  }
  status(actorId: string, room: Room) {
    const overrides: Partial<Record<ParticipationScope, boolean>> = {};
    for (const scope of [
      'global',
      ...(room.guildId ? ['guild'] : []),
      'room',
    ] as ParticipationScope[]) {
      const values = this.actors(actorId)
        .map(
          (actor) =>
            this.store.get<Preference>('settings', this.id(actor, scope, this.scopeId(room, scope)))
              ?.automatic,
        )
        .filter((value) => value !== undefined);
      if (values.length) overrides[scope] = !values.includes(false);
    }
    const targets = this.targets(room),
      targetAllowed =
        targets.mode === 'all' || this.actors(actorId).some((id) => targets.actorIds.includes(id));
    return {
      automatic: !Object.values(overrides).includes(false) && targetAllowed,
      overrides,
      targetAllowed,
      targetsSource: targets.source,
    };
  }
  set(actorId: string, room: Room, scope: ParticipationScope, automatic?: boolean) {
    z.enum(['global', 'guild', 'room']).parse(scope);
    z.boolean().optional().parse(automatic);
    const scopeId = this.scopeId(room, scope),
      id = this.id(actorId, scope, scopeId);
    return this.store.transaction(() => {
      if (automatic !== false)
        for (const actor of this.actors(actorId)) {
          if (actor !== actorId) this.store.remove('settings', this.id(actor, scope, scopeId));
        }
      if (automatic === undefined) this.store.remove('settings', id);
      else this.store.put<Preference>('settings', { id, actorId, scope, scopeId, automatic });
      if (automatic === false)
        for (const state of this.store.list<{ id: string; roomId?: string; actorId?: string }>(
          'interaction_states',
        )) {
          const target = state.roomId ? this.store.get<Room>('rooms', state.roomId) : undefined;
          if (
            state.id.startsWith('conversation:') &&
            state.actorId &&
            this.actors(actorId).includes(state.actorId) &&
            target &&
            (scope !== 'guild' || target.guildId) &&
            this.scopeId(target, scope) === scopeId
          )
            this.store.remove('interaction_states', state.id);
        }
      return this.status(actorId, room);
    });
  }
}
