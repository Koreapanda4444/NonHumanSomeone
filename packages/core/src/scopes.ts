import type { Repository, Room, Member } from './ports.js';
import type { IncomingEvent, Rating } from './types.js';
export interface Identity {
  id: string;
  platform: string;
  accountId: string;
  externalId: string;
  userId: string;
  active: boolean;
}
export const identityKey = (platform: string, accountId: string, externalId: string) =>
  JSON.stringify([platform, accountId, externalId]);
export function actorFor(store: Repository, e: IncomingEvent) {
  if (e.platform === 'web') return e.senderId;
  const key = identityKey(e.platform, e.accountId, e.senderId);
  return store.get<Identity>('identities', key)?.active
    ? store.get<Identity>('identities', key)!.userId
    : key;
}
export const scopeFor = (room: Room) =>
  JSON.stringify([room.platform, room.accountId, room.id, room.characterId, room.kind]);
export interface ScopedRecord {
  id: string;
  ownerId: string;
  scopeId: string;
  characterId: string;
  rating: Rating;
  expiresAt: number;
  status: string;
  validFrom?: number;
  validUntil?: number;
  needsConfirmation?: boolean;
}
export interface ReadContext {
  actorId: string;
  room: Room;
  now: number;
  cap: Rating;
  identityId?: string;
}
export interface MemoryGrant {
  id: string;
  memoryId: string;
  ownerId: string;
  identityId: string;
  active: boolean;
}
export function canRead(store: Repository, item: ScopedRecord, context: ReadContext) {
  if (
    item.status !== 'approved' ||
    (item.validFrom ?? -Infinity) > context.now ||
    (item.validUntil ?? Infinity) <= context.now ||
    item.needsConfirmation === true ||
    item.expiresAt <= context.now ||
    item.rating > context.cap ||
    item.characterId !== context.room.characterId
  )
    return false;
  if (item.scopeId === scopeFor(context.room))
    return context.room.kind === 'group' || item.ownerId === context.actorId;
  if (context.room.kind !== 'personal' || !context.identityId) return false;
  const identity = store.get<Identity>('identities', context.identityId);
  if (!identity?.active || identity.userId !== item.ownerId || context.actorId !== item.ownerId)
    return false;
  return store
    .list<MemoryGrant>('grants')
    .some(
      (g) =>
        g.memoryId === item.id &&
        g.ownerId === item.ownerId &&
        g.identityId === context.identityId &&
        g.active,
    );
}
export function isMember(store: Repository, roomId: string, userId: string) {
  return store.list<Member>('members').some((m) => m.roomId === roomId && m.userId === userId);
}
