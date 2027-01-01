import type { Express } from 'express';
import type { AppDependencies } from './app.js';
import { CharacterCatalog } from '../../../packages/core/src/characters.js';
import { RoomNavigation } from '../../../packages/core/src/room-navigation.js';
import { MemoryService } from '../../../packages/core/src/memory.js';
import { identityKey, scopeFor } from '../../../packages/core/src/scopes.js';
import { ceiling } from '../../../packages/core/src/policy.js';
export function registerConversationDirectory(app: Express, deps: AppDependencies) {
  app.get('/api/v1/conversations/directory', (req, res) => {
    const actor = req.user!.id,
      now = deps.now?.() ?? Date.now(),
      catalog = new CharacterCatalog(deps.store),
      navigation = new RoomNavigation(
        deps.store,
        (id) => deps.engine.turns(id),
        () => now,
      );
    const groups = new Map<string, { characterId: string; name: string; rooms: unknown[] }>();
    for (const room of navigation.list(actor)) {
      const character = catalog.revision(room.characterId, room.revision),
        cap = ceiling(
          room.rating,
          character.rating,
          deps.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
          deps.store.get<{ id: string; value: number }>('settings', 'user-rating:' + actor)
            ?.value ?? 0,
        );
      const identityId =
        room.kind === 'personal'
          ? identityKey(
              room.platform,
              room.accountId ?? 'local',
              room.platform === 'web' ? actor : (room.externalUserId ?? ''),
            )
          : undefined;
      const memories =
        room.kind === 'temporary'
          ? []
          : new MemoryService(deps.store).readable({ actorId: actor, room, now, cap, identityId });
      const group = groups.get(room.characterId) ?? {
        characterId: room.characterId,
        name: character.name,
        rooms: [],
      };
      group.rooms.push({
        id: room.id,
        name: room.name,
        kind: room.kind,
        platform: room.platform,
        revision: room.revision,
        accountId: room.accountId ?? null,
        externalUserId: room.kind === 'personal' ? (room.externalUserId ?? null) : null,
        guildId: room.guildId ?? null,
        threadId: room.threadId ?? null,
        archived: Boolean(room.archived),
        memory: {
          local: memories.filter((m) => m.scopeId === scopeFor(room)).length,
          shared: memories.filter((m) => m.scopeId !== scopeFor(room)).length,
          temporary: room.kind === 'temporary',
        },
        webInputDestination: room.platform === 'web' ? 'web-room' : 'local-management-only',
      });
      groups.set(room.characterId, group);
    }
    res.json({
      groups: [...groups.values()],
      automaticTranscriptMerge: false,
      identityMatching: 'verified-platform-account-and-user-id',
      asOf: now,
    });
  });
}
