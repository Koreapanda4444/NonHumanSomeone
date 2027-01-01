import { randomBytes, randomUUID, createHash } from 'node:crypto';
import type { Repository, Room, Member } from './ports.js';
import { identityKey, type Identity, type MemoryGrant } from './scopes.js';
import type { IncomingEvent } from './types.js';
import type { Memory } from './memory.js';
import type { Turn } from './engine.js';
import type { OutboxRecord } from './outbox.js';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export interface Link {
  id: string;
  userId: string;
  platform: 'discord' | 'instagram';
  codeHash: string;
  expiresAt: number;
  status: 'issued' | 'verified' | 'active' | 'revoked';
  identityId?: string;
  externalId?: string;
  accountId?: string;
}
export function permissionChange(store: Repository) {
  const version =
    (store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ?? 0) + 1;
  store.put('settings', { id: 'permissions-version', value: version });
  for (const a of store.list<OutboxRecord>('outbox'))
    if (a.status === 'queued') store.put('outbox', { ...a, status: 'cancelled' });
}
export class Links {
  constructor(readonly store: Repository) {}
  issue(userId: string, platform: Link['platform'], now: number) {
    const code = randomBytes(12).toString('base64url');
    const link: Link = {
      id: randomUUID(),
      userId,
      platform,
      codeHash: hash(code),
      expiresAt: now + 5 * 60000,
      status: 'issued',
    };
    this.store.put('links', link);
    return { link, code };
  }
  verify(code: string, event: IncomingEvent, now: number) {
    if (!event.direct || event.bot) throw Error('Verify only from your personal DM');
    const link = this.store
      .list<Link>('links')
      .find(
        (l) =>
          l.codeHash === hash(code) &&
          l.status === 'issued' &&
          l.expiresAt > now &&
          l.platform === event.platform,
      );
    if (!link) throw Error('Invalid expired or reused link code');
    const identityId = identityKey(event.platform, event.accountId, event.senderId);
    const existing = this.store.get<Identity>('identities', identityId);
    if (existing?.active && existing.userId !== link.userId) throw Error('Identity already linked');
    const next: Link = {
      ...link,
      status: 'verified',
      identityId,
      externalId: event.senderId,
      accountId: event.accountId,
    };
    this.store.put('links', next);
    return next;
  }
  confirm(userId: string, id: string, now: number) {
    const l = this.owned(userId, id);
    if (l.status === 'active' && this.store.get<Identity>('identities', l.identityId!)?.active)
      return l;
    if (l.status !== 'verified' || l.expiresAt <= now) throw Error('Verify in DM first');
    return this.store.transaction(() => {
      const existing = this.store.get<Identity>('identities', l.identityId!);
      if (existing?.active && existing.userId !== userId) throw Error('Identity already linked');
      const identity: Identity = {
        id: l.identityId!,
        platform: l.platform,
        accountId: l.accountId!,
        externalId: l.externalId!,
        userId,
        active: true,
      };
      this.store.put('identities', identity);
      this.reassign(identity.id, userId, identity);
      for (const previous of this.store.list<Link>('links'))
        if (
          previous.id !== l.id &&
          previous.userId === userId &&
          previous.identityId === identity.id &&
          previous.status === 'active'
        )
          this.store.put('links', { ...previous, status: 'revoked' });
      const next = { ...l, status: 'active' as const };
      this.store.put('links', next);
      permissionChange(this.store);
      return next;
    });
  }
  owned(userId: string, id: string) {
    const l = this.store.get<Link>('links', id);
    if (!l || l.userId !== userId) throw Error('Forbidden link');
    return l;
  }
  private revokeDerived(identityId: string) {
    const identity = this.store.get<Identity>('identities', identityId);
    if (!identity) return;
    for (const room of this.store.list<Room>('rooms'))
      if (
        room.kind === 'personal' &&
        room.platform === identity.platform &&
        room.accountId === identity.accountId &&
        room.externalUserId === identity.externalId
      ) {
        this.store.put('rooms', {
          ...room,
          segment: randomUUID(),
          policyVersion: room.policyVersion + 1,
        });
      }
  }
  private reassign(from: string, to: string, identity: Identity) {
    for (const r of this.store.list<Room>('rooms'))
      if (
        r.platform === identity.platform &&
        r.accountId === identity.accountId &&
        r.externalUserId === identity.externalId &&
        r.kind === 'personal' &&
        r.ownerId === from
      ) {
        this.store.put('rooms', { ...r, ownerId: to, policyVersion: r.policyVersion + 1 });
        for (const m of this.store.list<Member>('members'))
          if (m.roomId === r.id && m.userId === from)
            this.store.put('members', { ...m, userId: to });
      }
  }
  unlink(userId: string, id: string) {
    const l = this.owned(userId, id);
    if (l.status === 'revoked') return;
    this.store.transaction(() => {
      this.store.put('links', { ...l, status: 'revoked' });
      if (l.identityId) {
        this.revokeDerived(l.identityId);
        const identity = this.store.get<Identity>('identities', l.identityId);
        if (identity) {
          this.store.put('identities', { ...identity, active: false });
          this.reassign(userId, identity.id, identity);
        }
        for (const g of this.store.list<MemoryGrant>('grants'))
          if (g.identityId === l.identityId) this.store.put('grants', { ...g, active: false });
      }
      permissionChange(this.store);
    });
  }
  grant(userId: string, memoryId: string, identityId: string, active = true) {
    const m = this.store.get<Memory>('memories', memoryId),
      i = this.store.get<Identity>('identities', identityId),
      old = this.store.get<MemoryGrant>('grants', JSON.stringify([memoryId, identityId]));
    if (
      active
        ? !m || m.ownerId !== userId || m.status !== 'approved' || !i?.active || i.userId !== userId
        : !((m?.ownerId === userId || old?.ownerId === userId) && i?.userId === userId)
    )
      throw Error('Owned memory and identity required');
    if (old?.active === active) return old;
    const g: MemoryGrant = {
      id: JSON.stringify([memoryId, identityId]),
      memoryId,
      ownerId: userId,
      identityId,
      active,
    };
    this.store.transaction(() => {
      this.store.put('grants', g);
      if (!active) this.revokeDerived(identityId);
      permissionChange(this.store);
    });
    return g;
  }
}
