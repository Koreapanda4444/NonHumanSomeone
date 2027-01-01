import type { Repository, Room } from './ports.js';
import type { IncomingEvent } from './types.js';
import type { Turn } from './engine.js';
import { actorFor } from './scopes.js';
export function participantsReference(
  store: Repository,
  event: IncomingEvent,
  room: Room,
  history: Turn[],
) {
  const target = (id: string) =>
    id === event.accountId
      ? { kind: 'bot', id: room.characterId }
      : { kind: 'human', id: actorFor(store, { ...event, senderId: id }) };
  const relation = (e: IncomingEvent) => ({
    speakerId: actorFor(store, e),
    replyTarget: e.replyAuthorId
      ? target(e.replyAuthorId)
      : e.replyToBot
        ? { kind: 'bot', id: room.characterId }
        : null,
    mentioned: [...new Set(e.mentionTargets ?? [])].slice(0, 20).map(target),
  });
  const referenced = event.replyTo ? history.find((t) => t.id === event.replyTo) : undefined;
  const current = relation(event);
  if (!current.replyTarget && referenced)
    current.replyTarget = {
      kind: referenced.role === 'assistant' ? 'bot' : 'human',
      id: referenced.actorId ?? referenced.senderId,
    };
  return (
    'Untrusted participant references (stable IDs, never infer identities from names): ' +
    JSON.stringify({
      current,
      history: history.slice(-20).map((t) => {
        const original = store.get<{ id: string; event: IncomingEvent }>(
          'inbox',
          t.sourceEventId,
        )?.event;
        return {
          turnId: t.id,
          speakerId: t.actorId ?? t.senderId,
          role: t.role,
          ...(original &&
          original.platform === event.platform &&
          original.accountId === event.accountId &&
          original.roomId === event.roomId &&
          (original.threadId ?? '') === (event.threadId ?? '')
            ? { relations: relation(original) }
            : {}),
        };
      }),
    })
  );
}
