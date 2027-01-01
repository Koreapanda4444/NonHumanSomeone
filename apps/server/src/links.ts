import { ceiling } from '../../../packages/core/src/policy.js';
import { CharacterCatalog } from '../../../packages/core/src/characters.js';
import { scopeFor, isMember } from '../../../packages/core/src/scopes.js';
import type { Room } from '../../../packages/core/src/ports.js';
import type { Memory } from '../../../packages/core/src/memory.js';
import type { Turn } from '../../../packages/core/src/engine.js';
import type { Express } from 'express';
import { z } from 'zod';
import type { AppDependencies } from './app.js';
import { param } from './rooms.js';
import { Links, type Link } from '../../../packages/core/src/links.js';
import type { Identity, MemoryGrant } from '../../../packages/core/src/scopes.js';
import { MemoryService } from '../../../packages/core/src/memory.js';
export function registerLinks(app: Express, deps: AppDependencies) {
  const service = new Links(deps.store);
  const now = () => deps.now?.() ?? Date.now();
  app.get('/api/v1/links', (req, res) =>
    res.json({
      links: deps.store
        .list<Link>('links')
        .filter((l) => l.userId === req.user!.id)
        .map(({ codeHash: _, ...l }) => l),
      identities: deps.store
        .list<Identity>('identities')
        .filter((i) => i.userId === req.user!.id && i.active),
    }),
  );
  app.post('/api/v1/links', (req, res) => {
    const { platform } = z
      .object({ platform: z.enum(['discord', 'instagram']) })
      .strict()
      .parse(req.body);
    const { link, code } = service.issue(req.user!.id, platform, now());
    res.status(201).json({ id: link.id, code, expiresAt: link.expiresAt });
  });
  const context = (actorId: string, room: Room) => ({
    actorId,
    room,
    now: now(),
    cap: ceiling(
      room.rating,
      new CharacterCatalog(deps.store).revision(room.characterId, room.revision).rating,
      deps.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
      deps.store.get<{ id: string; value: number }>('settings', 'user-rating:' + actorId)?.value ??
        0,
    ),
  });
  app.get('/api/v1/links/:id/sharing', (req, res) => {
    const link = service.owned(req.user!.id, param(req, 'id')),
      actor = req.user!.id;
    const rooms = deps.store
      .list<Room>('rooms')
      .filter((r) => isMember(deps.store, r.id, actor) && r.kind !== 'temporary');
    const grants = deps.store
      .list<MemoryGrant>('grants')
      .filter((g) => g.ownerId === actor && g.identityId === link.identityId && g.active);
    const sourceId = z.string().optional().parse(req.query.sourceRoomId),
      page = z.coerce.number().int().min(1).default(1).parse(req.query.page);
    const source = sourceId ? rooms.find((r) => r.id === sourceId) : undefined;
    if (sourceId && !source) throw Error('Forbidden source room');
    const eligible = (room: Room) =>
      new MemoryService(deps.store)
        .readable(context(actor, room))
        .filter(
          (m) =>
            m.ownerId === actor &&
            m.scopeId === scopeFor(room) &&
            !!deps.store.get('memories', m.id),
        );
    const options =
      source && link.status === 'active'
        ? eligible(source).sort((a, b) => a.id.localeCompare(b.id))
        : [];
    const selected = grants.map((g) => {
      const memory = deps.store.get<Memory>('memories', g.memoryId),
        room = rooms.find((r) => memory?.scopeId === scopeFor(r)),
        available = room && memory && eligible(room).some((m) => m.id === memory.id);
      return {
        memoryId: g.memoryId,
        text: available ? memory.text : null,
        sourceRoom: available
          ? { id: room.id, name: room.name, characterId: room.characterId }
          : null,
        state: available ? 'available' : 'unavailable',
      };
    });
    const grantedIds = new Set(grants.map((g) => g.memoryId));
    const pending = deps.store
      .list<Turn>('turns')
      .filter(
        (t) =>
          !['sent', 'cancelled', 'failed', 'done', 'skipped'].includes(t.status) &&
          t.memoryIds?.some((id) => grantedIds.has(id)),
      );
    res.json({
      target: {
        platform: link.platform,
        accountId: link.accountId ?? null,
        externalId: link.externalId ?? null,
        identityId: link.identityId ?? null,
        status: link.status,
        kind: 'personal',
      },
      direction: 'selected-memory-to-target-dm',
      automaticReverseSharing: false,
      rawConversationMerge: false,
      rooms: rooms.map((r) => ({
        id: r.id,
        name: r.name,
        characterId: r.characterId,
        platform: r.platform,
        kind: r.kind,
      })),
      selected,
      impact: {
        activeGrants: grants.length,
        pendingSharedAnswers: pending.length,
        externalMessagesRecalled: false,
      },
      choices: {
        page,
        pageSize: 20,
        total: options.length,
        items: options.slice((page - 1) * 20, page * 20).map((m) => ({
          id: m.id,
          text: m.text,
          characterId: m.characterId,
          active: grantedIds.has(m.id),
        })),
      },
    });
  });
  app.post('/api/v1/links/:id/confirm', (req, res) => {
    const { codeHash: _, ...l } = service.confirm(req.user!.id, param(req, 'id'), now());
    res.json(l);
  });
  app.delete('/api/v1/links/:id', (req, res) => {
    service.unlink(req.user!.id, param(req, 'id'));
    res.json({ ok: true, alreadyDeliveredMessagesRecalled: false });
  });
  app.get('/api/v1/memories/:id/grants', (req, res) => {
    new MemoryService(deps.store).owned(req.user!.id, param(req, 'id'));
    res.json(
      deps.store
        .list<MemoryGrant>('grants')
        .filter((g) => g.memoryId === param(req, 'id') && g.ownerId === req.user!.id),
    );
  });
  app.post('/api/v1/memories/:id/grants', (req, res) => {
    const input = z
      .object({ identityId: z.string(), active: z.boolean().default(true) })
      .strict()
      .parse(req.body);
    if (input.active) {
      const memory = new MemoryService(deps.store).owned(req.user!.id, param(req, 'id'));
      const room = deps.store.list<Room>('rooms').find((r) => scopeFor(r) === memory.scopeId);
      if (
        !room ||
        !isMember(deps.store, room.id, req.user!.id) ||
        !new MemoryService(deps.store)
          .readable(context(req.user!.id, room))
          .some((m) => m.id === memory.id)
      )
        throw Error('Memory source unavailable');
    }
    res.json(service.grant(req.user!.id, param(req, 'id'), input.identityId, input.active));
  });
}
