import { replyTargets } from '../../../packages/core/src/reply-context.js';
import { historyPage, searchMessages } from '../../../packages/core/src/message-history.js';
import { CharacterCatalog } from '../../../packages/core/src/characters.js';
import { ceiling } from '../../../packages/core/src/policy.js';
import { RoomNavigation } from '../../../packages/core/src/room-navigation.js';
import { conversationPreferenceSchema } from '../../../packages/core/src/conversation-preferences.js';
import { deleteRoom } from '../../../packages/core/src/room-lifecycle.js';
import type { Express, Request } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppDependencies } from './app.js';
import { ApiError } from './app.js';
import type { Room, Member } from '../../../packages/core/src/ports.js';
import { isMember } from '../../../packages/core/src/scopes.js';
import { incomingSchema, eventKey } from '../../../packages/core/src/types.js';
import type { Turn } from '../../../packages/core/src/engine.js';
export const param = (req: Request, name: string) => String(req.params[name] ?? '');
export function mayManageRoom(user: { id: string; role: string }, room: Room) {
  return room.platform === 'discord' && room.guildId
    ? user.role === 'owner'
    : room.ownerId === user.id;
}
export function roomAccess(
  deps: AppDependencies,
  req: Request,
  id = param(req, 'id'),
  manage = false,
) {
  const r = deps.store.get<Room>('rooms', id);
  if (!r || !isMember(deps.store, id, req.user!.id)) throw new ApiError(404, 'Room not found');
  if (manage && !mayManageRoom(req.user!, r))
    throw new ApiError(
      403,
      r.platform === 'discord' && r.guildId
        ? 'Discord guild management in Web requires the NHS operator; use Discord commands to verify delegated roles'
        : 'Room owner required',
    );
  return r;
}
export function registerRooms(app: Express, deps: AppDependencies) {
  const { store, engine } = deps;
  const now = deps.now ?? (() => Date.now());
  const navigation = new RoomNavigation(store, (id) => engine.turns(id), now);
  app.patch('/api/v1/rooms/:id/navigation', (req, res) =>
    res.json(navigation.set(req.user!.id, roomAccess(deps, req), req.body)),
  );
  app.get('/api/v1/directory', (_req, res) =>
    res.json(
      store.list<{ id: string; name: string }>('users').map((u) => ({ id: u.id, name: u.name })),
    ),
  );
  app.delete('/api/v1/rooms/:id', (req, res) => {
    const room = roomAccess(deps, req, undefined, true);
    deps.media?.enqueueRoomCleanup(room.id);
    deleteRoom(store, room, now());
    if (deps.media) {
      const cleanup = deps.media.cleanupOrphans();
      void (deps.track ? deps.track(cleanup) : cleanup).catch(() => {});
    }
    engine.clearTemporary(req.user!.id);
    res.json({ ok: true });
  });
  app.get('/api/v1/rooms', (req, res) => {
    const q = String(req.query.q ?? '').toLowerCase();
    res.json(navigation.list(req.user!.id).filter((r) => r.name.toLowerCase().includes(q)));
  });
  app.post('/api/v1/rooms', (req, res) => {
    const input = z
      .object({
        name: z.string().min(1).max(100),
        kind: z.enum(['personal', 'group', 'temporary']).default('personal'),
      })
      .strict()
      .parse(req.body);
    const r: Room = {
      ...input,
      id: randomUUID(),
      ownerId: req.user!.id,
      platform: 'web',
      createdAt: now(),
      accountId: 'local',
      characterId: 'heesu',
      revision: 1,
      segment: randomUUID(),
      rating: 0,
      policyVersion: 1,
    };
    store.transaction(() => {
      store.put('rooms', r);
      store.put('members', {
        id: r.id + ':' + req.user!.id,
        roomId: r.id,
        userId: req.user!.id,
        role: 'owner',
      });
    });
    res.status(201).json(r);
  });
  app.patch('/api/v1/rooms/:id', (req, res) => {
    const r = roomAccess(deps, req, undefined, true);
    const patch = z
      .object({ name: z.string().min(1).max(100).optional(), archived: z.boolean().optional() })
      .strict()
      .parse(req.body);
    const next = { ...r, ...patch };
    store.put('rooms', next);
    res.json(next);
  });
  app.get('/api/v1/rooms/:id/members', (req, res) => {
    roomAccess(deps, req);
    res.json(store.list<Member>('members').filter((m) => m.roomId === param(req, 'id')));
  });
  app.post('/api/v1/rooms/:id/members', (req, res) => {
    const r = roomAccess(deps, req, undefined, true);
    const { userId } = z.object({ userId: z.string() }).strict().parse(req.body);
    if (r.kind !== 'group' || !store.get('users', userId))
      throw new ApiError(400, 'Group and existing user required');
    const m: Member = { id: r.id + ':' + userId, roomId: r.id, userId, role: 'member' };
    store.put('members', m);
    res.status(201).json(m);
  });
  app.delete('/api/v1/rooms/:id/members/:userId', (req, res) => {
    const r = roomAccess(deps, req, undefined, true);
    if (param(req, 'userId') === r.ownerId) throw new ApiError(400, 'Owner cannot be removed');
    for (const m of store.list<Member>('members'))
      if (m.roomId === r.id && m.userId === param(req, 'userId')) store.remove('members', m.id);
    store.put('rooms', { ...r, policyVersion: r.policyVersion + 1 });
    res.json({ ok: true });
  });
  function messageCap(req: Request, r: Room) {
    return ceiling(
      r.rating,
      new CharacterCatalog(store).revision(r.characterId, r.revision).rating,
      store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
      store.get<{ id: string; value: number }>('settings', 'user-rating:' + req.user!.id)?.value ??
        0,
    );
  }
  function readableTurns(req: Request, r: Room) {
    const cap = ceiling(
      r.rating,
      new CharacterCatalog(store).revision(r.characterId, r.revision).rating,
      store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
      store.get<{ id: string; value: number }>('settings', 'user-rating:' + req.user!.id)?.value ??
        0,
    );
    return historyPage(engine.turns(r.id), {}, now(), cap);
  }
  app.get('/api/v1/rooms/:id/messages/search', (req, res) =>
    res.json(searchMessages(readableTurns(req, roomAccess(deps, req)), req.query)),
  );
  app.get('/api/v1/rooms/:id/messages', (req, res) => {
    const r = roomAccess(deps, req);
    const readable = readableTurns(req, r),
      replyIds = new Set(
        replyTargets(store, engine.turns(r.id), {
          actorId: req.user!.id,
          room: r,
          now: now(),
          cap: messageCap(req, r),
        }).map((t) => t.id),
      ),
      quotes = new Map(
        readable.filter((t) => t.role === 'user' || t.status === 'sent').map((t) => [t.id, t]),
      );
    res.json(
      historyPage(readable, req.query, now(), 17).map((t) => ({
        ...t,
        replyAvailable: replyIds.has(t.id),
        requestOwnerId:
          t.role === 'assistant'
            ? (engine.findTurn(t.sourceEventId + ':user')?.actorId ??
              engine.findTurn(t.sourceEventId + ':user')?.senderId)
            : undefined,
        quote: t.replyTo ? quotes.get(t.replyTo)?.text.slice(0, 160) : undefined,
        pieces:
          t.status === 'sent' || t.imported ? t.pieces : t.pieces?.slice(0, t.deliveredPieces ?? 0),
        text:
          (t.deliveredPieces ?? 0) > 0 && t.status !== 'sent'
            ? (t.pieces ?? []).slice(0, t.deliveredPieces).join('\n\n')
            : t.role === 'assistant' && t.status !== 'sent' && !t.imported
              ? ''
              : t.text,
        attachments: (t.attachmentIds ?? []).map((id) => {
          try {
            return (
              deps.media?.publicMetadata(deps.media.metadata(req.user!.id, id)) ?? {
                id,
                mime: 'expired',
                name: '사용할 수 없는 파일',
              }
            );
          } catch {
            return { id, mime: 'expired', name: '만료된 파일' };
          }
        }),
      })),
    );
  });
  const messageSchema = z
    .object({
      clientRequestId: z.string().min(1).max(100),
      text: z.string().min(1).max(20000),
      replyTo: z.string().optional(),
      confirmedImage: z.boolean().optional(),
      conversation: conversationPreferenceSchema.optional(),
      attachments: z
        .array(z.object({ id: z.string(), mime: z.string() }))
        .max(5)
        .optional(),
    })
    .strict();
  function submit(
    req: Request,
    room: Room,
    input: z.infer<typeof messageSchema>,
    regeneratedFrom?: string,
  ) {
    if (
      input.replyTo &&
      !replyTargets(store, engine.turns(room.id), {
        actorId: req.user!.id,
        room,
        now: now(),
        cap: messageCap(req, room),
      }).some((t) => t.id === input.replyTo)
    )
      throw new ApiError(400, 'Reply target is no longer available in the current conversation');
    const attachments = (input.attachments ?? []).map((a) => {
      const media = deps.media?.metadata(req.user!.id, a.id);
      if (!media || media.roomId !== room.id)
        throw new ApiError(400, 'File does not belong to this room');
      return { id: media.id, mime: media.mime };
    });
    const event = incomingSchema.parse({
      eventId: req.user!.id + ':' + input.clientRequestId,
      platform: 'web',
      accountId: room.accountId,
      roomId: room.id,
      senderId: req.user!.id,
      occurredAt: now(),
      mentioned: true,
      text: input.text,
      replyTo: input.replyTo,
      attachments,
      imageConfirmed: input.confirmedImage ?? false,
      conversation: input.conversation,
      regeneratedFrom,
    });
    void engine.receive(event).catch(() => {});
    return { turnId: eventKey(event) + ':assistant', requestId: input.clientRequestId };
  }
  app.post('/api/v1/rooms/:id/messages', (req, res) =>
    res.status(202).json(submit(req, roomAccess(deps, req), messageSchema.parse(req.body))),
  );
  for (const [method, kind] of [
    ['patch', 'edit'],
    ['delete', 'delete'],
  ] as const)
    app[method]('/api/v1/turns/:id', (req, res) => {
      const t = engine.findTurn(param(req, 'id'));
      if (!t) throw new ApiError(404, 'Message not found');
      roomAccess(deps, req, t.roomId);
      const result = engine.mutateOwnMessage(t.id, req.user!.id, kind, req.body);
      if (deps.media) {
        const cleanup = deps.media.cleanupOrphans();
        void (deps.track ? deps.track(cleanup) : cleanup).catch(() => {});
      }
      res.json(result);
    });
  for (const method of ['get', 'post'] as const)
    app[method]('/api/v1/turns/:id/versions', (req, res) => {
      const turn = engine.findTurn(param(req, 'id'));
      if (!turn || turn.role !== 'assistant') throw new ApiError(404, 'Answer not found');
      const room = roomAccess(deps, req, turn.roomId);
      res.json(
        engine.answerVersions(turn.id, req.user!.id, messageCap(req, room), method === 'post'),
      );
    });
  app.post('/api/v1/turns/:id/image-confirmation', (req, res) => {
    z.object({ decision: z.literal('cancel') })
      .strict()
      .parse(req.body);
    const turn = engine.findTurn(param(req, 'id'));
    if (!turn) throw new ApiError(404, 'Image proposal unavailable');
    roomAccess(deps, req, turn.roomId);
    res.json(engine.cancelImageConfirmation(turn.id, req.user!.id));
  });
  app.post('/api/v1/turns/:id/cancel', (req, res) => {
    const id = param(req, 'id');
    const t = engine.findTurn(id);
    if (t) roomAccess(deps, req, t.roomId);
    engine.cancel(id, req.user!.id);
    res.json({ ok: true });
  });
  app.post('/api/v1/turns/:id/regenerate', (req, res) => {
    const t = engine.findTurn(param(req, 'id'));
    if (!t || t.role !== 'assistant') throw new ApiError(404, 'Turn not found');
    const room = roomAccess(deps, req, t.roomId);
    const source = engine.findTurn(t.sourceEventId + ':user');
    if (source?.deleted || (source?.expiresAt ?? 0) <= now() || !source?.text)
      throw new ApiError(404, 'Source no longer available');
    if (!source || (source.senderId !== req.user!.id && source.actorId !== req.user!.id))
      throw new ApiError(403, 'Only your own turn can be regenerated');
    const input = z
      .object({ clientRequestId: z.string().min(1).max(100) })
      .strict()
      .parse(req.body);
    res.status(202).json({
      ...submit(
        req,
        room,
        {
          ...input,
          text: source.text,
          attachments: engine.sourceEvent(t.sourceEventId)?.attachments ?? [],
          confirmedImage: engine.sourceEvent(t.sourceEventId)?.imageConfirmed ?? false,
          ...(source.replyTo ? { replyTo: source.replyTo } : {}),
        },
        t.id,
      ),
      regeneratedFrom: t.id,
    });
  });
  app.get('/api/v1/rooms/:id/events', (req, res) => {
    const room = roomAccess(deps, req);
    let cursor = Number(req.get('Last-Event-ID') ?? req.query.after ?? 0);
    if (!Number.isSafeInteger(cursor) || cursor < 0)
      throw new ApiError(400, 'Invalid event cursor');
    res.set({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    res.flushHeaders();
    const send = (event: { sequence: number; roomId: string }) => {
      if (event.roomId !== room.id || event.sequence <= cursor) return;
      if (
        !isMember(store, room.id, req.user!.id) ||
        !(
          store.get<{ id: string; expiresAt: number }>('sessions', req.sessionId!)?.expiresAt! >
          now()
        )
      ) {
        res.end();
        return;
      }
      cursor = event.sequence;
      res.write(`id: ${cursor}\nevent: turn\ndata: ${JSON.stringify(event)}\n\n`);
    };
    for (const e of engine.progress.since(room.id, cursor)) send(e);
    const unsubscribe = engine.progress.subscribe(send);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
    heartbeat.unref();
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });
}
