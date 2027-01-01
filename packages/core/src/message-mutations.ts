import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Repository, Room } from './ports.js';
import type { Turn } from './engine.js';
import type { InboxRecord } from './inbox.js';
import { incomingSchema, eventKey } from './types.js';
import { MemoryService } from './memory.js';
import { CharacterCatalog } from './characters.js';
import { ceiling, permitted, classify } from './policy.js';
import { isMember } from './scopes.js';
export const mutationSchema = z
  .object({
    clientRequestId: z.string().min(8).max(100),
    text: z.string().min(1).max(20000).optional(),
  })
  .strict();
export interface MutationResult {
  turnId?: string;
  kind: 'edit' | 'delete';
  externalState: 'not_applicable' | 'unverified';
  invalidated: number;
}
/** Edits replace an immutable source. Deleted source IDs stay tombstoned across backup restore. */
export function mutateMessage(
  store: Repository,
  actorId: string,
  room: Room,
  original: Turn,
  kind: 'edit' | 'delete',
  input: unknown,
  now: number,
): MutationResult {
  const request = mutationSchema.parse(input);
  if (
    original.role !== 'user' ||
    (original.actorId ?? original.senderId) !== actorId ||
    original.roomId !== room.id ||
    !isMember(store, room.id, actorId)
  )
    throw Error('Only your own message can be changed');
  const id = 'message-mutation:' + JSON.stringify([actorId, original.id, request.clientRequestId]),
    fingerprint = createHash('sha256')
      .update(JSON.stringify([kind, request.text]))
      .digest('hex'),
    prior = store.get<{ id: string; fingerprint: string; result: MutationResult }>('settings', id);
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw Error('Request ID already used');
    return prior.result;
  }
  if (original.deleted || original.expiresAt <= now) throw Error('Message no longer available');
  if (kind === 'edit' && !request.text?.trim()) throw Error('Text required');
  const cap = ceiling(
    room.rating,
    new CharacterCatalog(store).revision(room.characterId, room.revision).rating,
    store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
    store.get<{ id: string; value: number }>('settings', 'user-rating:' + actorId)?.value ?? 0,
  );
  if (kind === 'edit' && !permitted(request.text!, cap))
    throw Error('Message exceeds content ceiling');
  const oldEvent = store.get<InboxRecord>('inbox', original.sourceEventId)?.event;
  return store.transaction(() => {
    const before = store.list<Turn>('turns').filter((t) => !t.deleted).length;
    new MemoryService(store).invalidate(room.id, [original.id], original.id, now, {
      preserveSegment: true,
    });
    for (const schedule of store.list<{
      id: string;
      topicSourceId?: string;
      status: string;
      revision?: number;
    }>('schedules'))
      if (schedule.topicSourceId === original.id && ['queued', 'sending'].includes(schedule.status))
        store.put('schedules', {
          ...schedule,
          status: 'cancelled',
          consent: false,
          revision: (schedule.revision ?? 1) + 1,
        });
    const result: MutationResult = {
      kind,
      externalState: room.platform === 'web' ? 'not_applicable' : 'unverified',
      invalidated: before - store.list<Turn>('turns').filter((t) => !t.deleted).length,
    };
    if (kind === 'edit') {
      const event = incomingSchema.parse({
        ...oldEvent,
        eventId: 'edit-' + randomUUID(),
        platform: room.platform,
        accountId: room.accountId,
        roomId: room.externalRoomId ?? room.id,
        senderId: original.senderId,
        threadId: room.threadId,
        occurredAt: original.at,
        text: request.text,
        attachments: oldEvent?.attachments ?? [],
        imageConfirmed: false,
        regeneratedFrom: undefined,
        sourceEventIds: undefined,
      });
      const source = eventKey(event),
        turn: Turn = {
          ...original,
          id: source + ':user',
          text: request.text!,
          sourceEventId: source,
          deleted: false,
          status: 'sent',
          rating: classify(request.text!) as Turn['rating'],
          localMutation: {
            kind: 'edit',
            at: now,
            previousId: original.id,
            externalState: result.externalState,
          },
        };
      store.put('inbox', {
        id: source,
        event,
        sequence: Math.floor(original.sequence / 2),
        status: 'done',
      });
      // Free the original visible sequence slot; tombstoned source IDs retain no display position.
      const deleted = store.get<Turn>('turns', original.id)!;
      const archivedSequence =
        Math.min(
          0,
          ...store
            .list<Turn>('turns')
            .filter((t) => t.roomId === room.id)
            .map((t) => t.sequence),
        ) - 1;
      store.put('turns', { ...deleted, sequence: archivedSequence });
      store.put('turns', turn);
      result.turnId = turn.id;
    }
    store.put('settings', { id, roomId: room.id, actorId, fingerprint, result });
    return result;
  });
}
