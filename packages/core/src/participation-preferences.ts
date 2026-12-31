import { z } from 'zod';
import type { Repository, Room } from './ports.js';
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
    return { automatic: !Object.values(overrides).includes(false), overrides };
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
