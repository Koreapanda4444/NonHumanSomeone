import { ModelJobs } from '../../../packages/core/src/model-jobs.js';
import { Reactions, reactionAssetsSchema } from '../../../packages/core/src/reactions.js';
import { permissionChange } from '../../../packages/core/src/links.js';
import { localCandidates, parseRelativeTime } from '../../../packages/core/src/relative-time.js';
import { Timezones, timezoneSchema } from '../../../packages/core/src/timezones.js';
import { MemoryReview } from '../../../packages/core/src/memory-review.js';
import { MemoryIndex } from '../../../packages/core/src/embeddings.js';
import {
  memoryTypeSchema,
  memoryType,
  memoryEvidence,
} from '../../../packages/core/src/memory-types.js';
import {
  compositionSchema,
  compositionSettings,
} from '../../../packages/core/src/message-composition.js';
import {
  exportCharacter,
  reviewCharacter,
  importCharacter,
  characterChanges,
  characterDefinition,
} from '../../../packages/core/src/character-transfer.js';
import { effectiveSettings } from '../../../packages/core/src/effective-settings.js';
import { tracked } from './app.js';
import type { Express, Request } from 'express';
import { z } from 'zod';
import { ApiError, owner, type AppDependencies } from './app.js';
import { roomAccess, param } from './rooms.js';
import {
  CharacterCatalog,
  characterSchema,
  type CharacterRecord,
} from '../../../packages/core/src/characters.js';
import { instructions } from '../../../packages/core/src/style.js';
import { MemoryService, type Memory } from '../../../packages/core/src/memory.js';
import { Schedules, type Schedule } from '../../../packages/core/src/schedules.js';
import { SummaryService, type Summary } from '../../../packages/core/src/summaries.js';
import { identityKey, canRead } from '../../../packages/core/src/scopes.js';
import type { Turn } from '../../../packages/core/src/engine.js';
import { isMember } from '../../../packages/core/src/scopes.js';
import type { Room } from '../../../packages/core/src/ports.js';
import { scopeFor, type ReadContext } from '../../../packages/core/src/scopes.js';
import { ceiling, permitted } from '../../../packages/core/src/policy.js';
export function context(deps: AppDependencies, req: Request, roomId: string): ReadContext {
  const room = roomAccess(deps, req, roomId);
  const character = new CharacterCatalog(deps.store).revision(room.characterId, room.revision);
  return {
    actorId: req.user!.id,
    room,
    identityId: identityKey('web', 'local', req.user!.id),
    now: deps.now?.() ?? Date.now(),
    cap: ceiling(
      room.rating,
      character.rating,
      deps.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
      deps.store.get<{ id: string; value: number }>('settings', 'user-rating:' + req.user!.id)
        ?.value ?? 0,
    ),
  };
}
export function registerFeatures(app: Express, deps: AppDependencies) {
  const { store, engine } = deps;
  const chars = new CharacterCatalog(store),
    memories = new MemoryService(store);
  const schedules = new Schedules(store, deps.now?.() ?? Date.now(), deps.now ?? Date.now);
  app.get(
    '/api/v1/characters/:id/avatar',
    tracked(deps, async (req, res) => {
      const c = req.query.revision
        ? chars.revision(
            param(req, 'id'),
            z.coerce.number().int().positive().parse(req.query.revision),
          )
        : chars.get(param(req, 'id'));
      if (!deps.media || !c.presentation.avatarMediaId) throw new ApiError(404, 'Default avatar');
      try {
        const { media, bytes } = await deps.media.read(req.user!.id, c.presentation.avatarMediaId);
        if (!media.mime.startsWith('image/')) throw Error('not_image');
        res.set({ 'Content-Type': media.mime, 'Cache-Control': 'no-store' }).send(bytes);
      } catch {
        throw new ApiError(404, 'Default avatar');
      }
    }),
  );
  app.get('/api/v1/characters/:id/usage', owner, (req, res) =>
    res.json(
      store
        .list<Room>('rooms')
        .filter((r) => r.characterId === param(req, 'id'))
        .map((r) => ({
          id: r.id,
          name: isMember(store, r.id, req.user!.id) ? r.name : '비공개 대화',
        })),
    ),
  );
  app.get('/api/v1/characters', (_req, res) =>
    res.json(store.list<CharacterRecord>('characters').map((c) => chars.get(c.id))),
  );
  app.post('/api/v1/characters', owner, (req, res) => res.status(201).json(chars.create(req.body)));
  app.patch('/api/v1/characters/:id', owner, (req, res) =>
    res.json(chars.publish(param(req, 'id'), req.body)),
  );
  app.get('/api/v1/characters/:id/revisions', (req, res) => {
    chars.get(param(req, 'id'));
    res.json(
      store
        .list<CharacterRecord & { characterId: string }>('character_revisions')
        .filter((c) => c.characterId === param(req, 'id'))
        .map((c) => chars.revision(c.characterId, c.revision)),
    );
  });
  app.post('/api/v1/characters/:id/clone', owner, (req, res) =>
    res
      .status(201)
      .json(
        chars.clone(param(req, 'id'), z.object({ id: z.string() }).strict().parse(req.body).id),
      ),
  );
  app.post('/api/v1/characters/:id/restore', owner, (req, res) =>
    res.json(
      chars.restore(
        param(req, 'id'),
        z.object({ revision: z.number().int().positive() }).strict().parse(req.body).revision,
      ),
    ),
  );
  app.delete('/api/v1/characters/:id', owner, (req, res) =>
    res.json({
      rooms: chars.deactivate(
        param(req, 'id'),
        typeof req.query.replacement === 'string' ? req.query.replacement : undefined,
      ),
    }),
  );
  app.post(
    '/api/v1/characters/:id/preview',
    tracked(deps, async (req, res) => {
      const { text, character, comparisonRevision } = z
        .object({
          text: z.string().min(1).max(2000),
          character: characterSchema.optional(),
          comparisonRevision: z.number().int().positive().optional(),
        })
        .strict()
        .parse(req.body);
      const c = character ?? chars.get(param(req, 'id'));
      const generate = async (definition: typeof c) => {
        const cap = ceiling(
          definition.rating,
          store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
          store.get<{ id: string; value: number }>('settings', 'user-rating:' + req.user!.id)
            ?.value ?? 0,
        );
        if (!permitted(text, cap)) throw new ApiError(400, 'Preview exceeds content ceiling');
        const output = await engine.provider.generate({
          purpose: 'text',
          context: {
            requestId: 'preview:' + crypto.randomUUID(),
            actorId: req.user!.id,
            characterId: definition.id,
            models: definition.models,
          },
          system: instructions(definition, {}, cap, { text, referenceChars: text.length }),
          messages: [{ role: 'user', content: text }],
          maxTokens: 700,
          signal: deps.signal,
        });
        if (!permitted(output.text, cap))
          throw new ApiError(400, 'Preview outside content ceiling');
        return output.text;
      };
      const selected = comparisonRevision
        ? chars.revision(param(req, 'id'), comparisonRevision)
        : undefined;
      const output = await generate(c);
      const comparison = selected
        ? {
            revision: selected.revision,
            text: await generate(selected),
            changes: characterChanges(characterDefinition(selected), characterDefinition(c)),
          }
        : undefined;
      res.json({ text: output, saved: false, ...(comparison ? { comparison } : {}) });
    }),
  );
  app.get('/api/v1/rooms/:id/memory/index', (req, res) =>
    res.json(
      new MemoryIndex(store, engine.options.embeddings?.(), engine.clock).status(
        context(deps, req, param(req, 'id')),
      ),
    ),
  );
  app.post(
    '/api/v1/rooms/:id/memory/index',
    tracked(deps, async (req, res) => {
      const input = z
        .object({
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(100).default(100),
        })
        .strict()
        .parse(req.body);
      res.json(
        await new MemoryIndex(store, engine.options.embeddings?.(), engine.clock).reindex(
          context(deps, req, param(req, 'id')),
          deps.signal,
          input.offset,
          input.limit,
        ),
      );
    }),
  );
  app.delete('/api/v1/rooms/:id/memory/index', (req, res) => {
    new MemoryIndex(store, engine.options.embeddings?.(), engine.clock).clear(
      context(deps, req, param(req, 'id')),
    );
    res.json({ ok: true });
  });
  app.get('/api/v1/rooms/:id/state', (req, res) => {
    const room = roomAccess(deps, req);
    res.json(engine.readState(room.id));
  });
  app.post('/api/v1/rooms/:id/state/reset', (req, res) => {
    z.object({}).strict().parse(req.body);
    const room = roomAccess(deps, req, undefined, true);
    res.json(engine.resetState(room.id));
  });
  app.get('/api/v1/rooms/:id/settings', (req, res) => {
    const room = roomAccess(deps, req);
    res.json({
      room,
      memoryExtraction: store.get('settings', 'memory-extraction:' + room.id) ?? {
        value: { enabled: false, maxCandidates: 3 },
      },
      composition: compositionSettings(store, room.id),
      effective: effectiveSettings(store, room, chars.revision(room.characterId, room.revision)),
      style: store.get('settings', 'room-style:' + room.id),
      behavior: store.get('settings', 'room-behavior:' + room.id),
    });
  });
  app.patch('/api/v1/rooms/:id/settings', (req, res) => {
    const room = roomAccess(deps, req, undefined, true);
    const input = z
      .object({
        characterId: z.string().optional(),
        revision: z.number().int().positive().optional(),
        rating: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(17)]).optional(),
        style: characterSchema.shape.style.partial().optional(),
        enabled: z.boolean().optional(),
        participation: z.boolean().optional(),
        composition: compositionSchema.partial().optional(),
        memoryExtraction: z
          .object({
            enabled: z.boolean(),
            maxCandidates: z.number().int().min(1).max(5).default(3),
          })
          .strict()
          .optional(),
      })
      .strict()
      .parse(req.body);
    store.transaction(() => {
      if (input.characterId) chars.bind(room.id, input.characterId, input.revision);
      const current = store.get<typeof room>('rooms', room.id)!;
      store.put('rooms', {
        ...current,
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        policyVersion: current.policyVersion + 1,
      });
      if (input.memoryExtraction)
        store.put('settings', {
          id: 'memory-extraction:' + room.id,
          value: input.memoryExtraction,
        });
      if (input.composition)
        store.put('settings', {
          id: 'message-composition:' + room.id,
          value: { ...compositionSettings(store, room.id), ...input.composition },
        });
      if (input.style) store.put('settings', { id: 'room-style:' + room.id, value: input.style });
      if (input.enabled !== undefined || input.participation !== undefined)
        store.put('settings', {
          ...store.get('settings', 'room-behavior:' + room.id),
          id: 'room-behavior:' + room.id,
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          ...(input.participation !== undefined ? { participation: input.participation } : {}),
        });
      engine.outbox.cancel((a) => a.destination.roomId === room.id);
    });
    res.json(store.get('rooms', room.id));
  });
  app.get('/api/v1/rooms/:id/memories/review', (req, res) => {
    const options = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
        status: z.enum(['all', 'candidate', 'approved', 'recheck', 'cancelled']).optional(),
        type: memoryTypeSchema.optional(),
        q: z.string().max(200).optional(),
      })
      .strict()
      .parse(req.query);
    res.json(new MemoryReview(store).list(context(deps, req, param(req, 'id')), options));
  });
  app.post('/api/v1/rooms/:id/memories/review', (req, res) => {
    const input = z
      .object({
        ids: z.array(z.string()).min(1).max(50),
        action: z.enum(['approve', 'pin', 'unpin', 'expire', 'delete']),
        expiresAt: z.number().finite().optional(),
      })
      .strict()
      .parse(req.body);
    res.json(new MemoryReview(store).batch(context(deps, req, param(req, 'id')), input));
  });
  app.post(
    '/api/v1/rooms/:id/memories/search',
    tracked(deps, async (req, res) => {
      const input = z
        .object({ q: z.string().min(1).max(200) })
        .strict()
        .parse(req.body);
      res.json(
        await new MemoryIndex(store, engine.options.embeddings?.(), engine.clock).search(
          context(deps, req, param(req, 'id')),
          input.q,
          deps.signal,
        ),
      );
    }),
  );
  app.get('/api/v1/memories', (req, res) => {
    const ctx = context(deps, req, z.string().parse(req.query.roomId));
    res.json(
      store
        .list<Memory>('memories')
        .filter(
          (m) =>
            m.rating <= ctx.cap &&
            m.expiresAt > ctx.now &&
            m.scopeId === scopeFor(ctx.room) &&
            m.characterId === ctx.room.characterId &&
            (m.ownerId === req.user!.id || canRead(store, m, ctx)) &&
            m.status !== 'deleted' &&
            m.status !== 'superseded',
        )
        .map((m) => ({ ...m, memoryType: memoryType(m), evidence: memoryEvidence(m, ctx.now) })),
    );
  });
  app.get('/api/v1/memories/:id/sources', (req, res) => {
    const ctx = context(deps, req, z.string().parse(req.query.roomId));
    const memory = store.get<Memory>('memories', param(req, 'id'));
    if (
      !memory ||
      memory.rating > ctx.cap ||
      memory.expiresAt <= ctx.now ||
      !(
        (memory.ownerId === req.user!.id && memory.scopeId === scopeFor(ctx.room)) ||
        canRead(store, memory, ctx)
      )
    )
      throw new ApiError(404, 'Memory not found');
    res.json(
      memory.sourceIds.map((id) => {
        const turn = store.get<Turn>('turns', id);
        const correction = store.get<{ id: string; text: string; at: number }>(
          'memory_sources',
          id,
        );
        return turn
          ? {
              text: turn.deleted
                ? '삭제된 출처'
                : turn.expiresAt <= ctx.now || turn.rating > ctx.cap
                  ? '만료되었거나 범위 밖인 출처'
                  : turn.text,
              at: turn.at,
              kind: '대화 메시지',
            }
          : correction
            ? { text: correction.text, at: correction.at, kind: '직접 정정' }
            : { text: '원문을 복원할 수 없는 출처', kind: '참조' };
      }),
    );
  });
  app.post('/api/v1/memories', (req, res) => {
    const input = z
      .object({
        roomId: z.string(),
        text: z.string(),
        sourceIds: z.array(z.string()).min(1),
        explicit: z.boolean().default(false),
        memoryType: memoryTypeSchema.optional(),
        eventAt: z.number().finite().optional(),
        expiresAt: z.number().finite().optional(),
        keywords: z.array(z.string().max(50)).max(30).default([]),
      })
      .strict()
      .parse(req.body);
    res
      .status(201)
      .json(
        memories.propose(
          context(deps, req, input.roomId),
          input.text,
          input.sourceIds,
          input.explicit,
          input.keywords,
          { type: input.memoryType, expiresAt: input.expiresAt, eventAt: input.eventAt },
        ),
      );
  });
  app.get('/api/v1/memories/:id/duplicates', (req, res) =>
    res.json(
      memories.duplicates(context(deps, req, z.string().parse(req.query.roomId)), param(req, 'id')),
    ),
  );
  app.post('/api/v1/memories/merge', (req, res) => {
    const input = z
      .object({ roomId: z.string(), ids: z.array(z.string()), primaryId: z.string() })
      .strict()
      .parse(req.body);
    res.json(memories.merge(context(deps, req, input.roomId), input.ids, input.primaryId));
  });
  app.post('/api/v1/memories/:id/unmerge', (req, res) => {
    const input = z.object({ roomId: z.string() }).strict().parse(req.body);
    res.json(memories.unmerge(context(deps, req, input.roomId), param(req, 'id')));
  });
  app.patch('/api/v1/memories/:id', (req, res) => {
    const input = z
      .object({
        roomId: z.string(),
        approve: z.boolean().optional(),
        operation: z.enum(['replace', 'cancel', 'recheck']).optional(),
        validFrom: z.number().finite().optional(),
        importance: z.number().int().min(0).max(100).optional(),
        text: z.string().optional(),
        pinned: z.boolean().optional(),
        expiresAt: z.number().finite().optional(),
        keywords: z.array(z.string().max(50)).max(30).optional(),
      })
      .strict()
      .parse(req.body);
    const ctx = context(deps, req, input.roomId);
    let m = memories.owned(req.user!.id, param(req, 'id'));
    if (m.scopeId !== scopeFor(ctx.room)) throw new ApiError(403, 'Memory scope mismatch');
    if (input.operation)
      m = memories.revise(ctx, m.id, {
        operation: input.operation,
        text: input.text,
        validFrom: input.validFrom,
      });
    else if (input.text !== undefined) m = memories.correct(ctx, m.id, input.text);
    if (input.approve) m = memories.approve(req.user!.id, m.id, ctx.now);
    m = {
      ...m,
      ...(input.importance !== undefined ? { importance: input.importance } : {}),
      ...(input.pinned !== undefined
        ? {
            pinned: input.pinned,
            expiresAt: input.pinned ? Number.MAX_SAFE_INTEGER : ctx.now + 90 * 86400000,
          }
        : {}),
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
      ...(input.keywords ? { keywords: input.keywords } : {}),
    };
    store.put('memories', m);
    res.json(m);
  });
  app.delete('/api/v1/memories/:id', (req, res) => {
    const ctx = context(deps, req, z.string().parse(req.query.roomId));
    const m = memories.owned(req.user!.id, param(req, 'id'));
    if (m.scopeId !== scopeFor(ctx.room)) throw new ApiError(403, 'Memory scope mismatch');
    memories.delete(ctx, m.id);
    res.json({ ok: true });
  });
  app.post(
    '/api/v1/rooms/:id/summaries/refresh',
    tracked(deps, async (req, res) =>
      res.json(
        await new ModelJobs(store, engine.provider, engine.clock).refresh(
          context(deps, req, param(req, 'id')),
          true,
          deps.signal,
        ),
      ),
    ),
  );
  app.get('/api/v1/summaries', (req, res) => {
    const ctx = context(deps, req, z.string().parse(req.query.roomId));
    res.json(
      store
        .list<Summary>('summaries')
        .filter(
          (s) =>
            s.scopeId === scopeFor(ctx.room) &&
            s.status !== 'deleted' &&
            s.expiresAt > ctx.now &&
            s.rating <= ctx.cap,
        ),
    );
  });
  app.post(
    '/api/v1/summaries',
    tracked(deps, async (req, res) => {
      const input = z
        .object({
          roomId: z.string(),
          sourceIds: z.array(z.string()).min(1).max(50),
          type: z.enum(['event', 'agreement', 'dialogue']).optional(),
          replaces: z.string().optional(),
        })
        .strict()
        .parse(req.body);
      const ctx = context(deps, req, input.roomId),
        draft = new SummaryService(store).propose(ctx, input.sourceIds, input);
      res
        .status(201)
        .json(
          await new ModelJobs(store, engine.provider, engine.clock).summarize(
            ctx,
            draft,
            deps.signal,
          ),
        );
    }),
  );
  for (const action of ['approve', 'withdraw', 'cancel'] as const)
    app.post('/api/v1/summaries/:id/' + action, (req, res) => {
      const summary = store.get<Summary>('summaries', param(req, 'id'));
      if (!summary) throw new ApiError(404, 'Summary not found');
      const ctx = context(deps, req, JSON.parse(summary.scopeId)[2]);
      if (summary.rating > ctx.cap || summary.expiresAt <= ctx.now)
        throw new ApiError(404, 'Summary not available');
      const service = new SummaryService(store);
      res.json(
        action === 'approve'
          ? service.approve(summary.id, req.user!.id, ctx.now)
          : service.withdraw(summary.id, req.user!.id, ctx.now, action === 'cancel'),
      );
    });
  app.post('/api/v1/rooms/:id/time/parse', (req, res) => {
    const room = roomAccess(deps, req),
      input = z
        .object({
          text: z.string().min(1).max(300),
          timezone: timezoneSchema.optional(),
          sourceTurnId: z.string().optional(),
        })
        .strict()
        .parse(req.body);
    let at = deps.now?.() ?? engine.clock.now();
    if (input.sourceTurnId) {
      const turn = engine.findTurn(input.sourceTurnId);
      if (
        !turn ||
        turn.roomId !== room.id ||
        turn.deleted ||
        turn.expiresAt <= at ||
        turn.role !== 'user' ||
        (turn.actorId ?? turn.senderId) !== req.user!.id
      )
        throw new ApiError(404, 'Source not available');
      at = turn.at;
    }
    res.json(
      parseRelativeTime(
        input.text,
        at,
        input.timezone ?? new Timezones(store).forActor(req.user!.id).timezone,
      ),
    );
  });
  app.get('/api/v1/rooms/:id/reactions', (req, res) => {
    const room = roomAccess(deps, req, param(req, 'id')),
      r = new Reactions(store);
    res.json({ enabled: r.enabled(req.user!.id, room), assets: r.assets(room) });
  });
  app.patch('/api/v1/rooms/:id/reactions', (req, res) => {
    const room = roomAccess(deps, req, param(req, 'id'));
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    new Reactions(store).setEnabled(req.user!.id, room, enabled);
    permissionChange(store);
    res.json({ enabled });
  });
  app.put('/api/v1/rooms/:id/reactions/assets', (req, res) => {
    const room = roomAccess(deps, req, param(req, 'id'));
    if (room.ownerId !== req.user!.id && req.user!.role !== 'owner')
      throw new ApiError(403, 'Room owner required');
    const { assets } = z.object({ assets: z.unknown() }).strict().parse(req.body);
    const parsed = importReactions(assets, room, req.user!.id);
    res.json({ assets: new Reactions(store).setAssets(room, parsed) });
  });
  function importReactions(value: unknown, room: Room, actor: string) {
    const parsed = reactionAssetsSchema.parse(value);
    for (const a of parsed)
      if (a.mediaId) {
        const m = deps.media?.metadata(actor, a.mediaId);
        if (
          !m ||
          m.roomId !== room.id ||
          (a.kind === 'gif'
            ? m.mime !== 'image/gif'
            : !['image/png', 'image/webp', 'image/jpeg'].includes(m.mime))
        )
          throw new ApiError(400, 'Unavailable reaction asset');
      }
    return parsed;
  }
  app.get('/api/v1/schedules/policy', (req, res) => res.json(schedules.policy(req.user!.id)));
  app.put('/api/v1/schedules/policy', (req, res) =>
    res.json(schedules.setPolicy(req.user!.id, req.body)),
  );
  app.get('/api/v1/schedules', (req, res) =>
    res.json(store.list<Schedule>('schedules').filter((s) => s.ownerId === req.user!.id)),
  );
  const scheduleInput = z
    .object({
      roomId: z.string(),
      dueAt: z.number().finite().optional(),
      localTime: z.string().optional(),
      timezone: timezoneSchema,
      text: z.string(),
      kind: z.enum(['reminder', 'followup']).default('reminder'),
      consent: z.literal(true),
      quietStart: z.string().default('22:00'),
      quietEnd: z.string().default('08:00'),
      requestId: z.string().min(8).max(100).optional(),
      topic: z.string().trim().min(1).max(200).optional(),
      topicSourceId: z.string().optional(),
    })
    .strict()
    .refine(
      (x) => (x.dueAt === undefined) !== (x.localTime === undefined),
      'Specify UTC or local time',
    );
  const validateSchedule = (req: Parameters<typeof roomAccess>[1]) => {
    const input = scheduleInput.parse(req.body);
    if (roomAccess(deps, req, input.roomId).platform === 'instagram')
      throw new ApiError(400, 'Unsolicited Instagram schedules are disabled');
    if (input.kind === 'followup' && !input.topic)
      throw new ApiError(400, 'Follow-up requires explicit topic consent');
    const candidates = input.localTime
      ? localCandidates(input.localTime, input.timezone)
      : [input.dueAt!];
    if (candidates.length !== 1)
      throw new ApiError(
        400,
        'Time is ambiguous or nonexistent. Confirm an exact UTC instant and timezone.',
      );
    const { localTime: _local, ...rest } = input;
    return { ...rest, dueAt: candidates[0]! };
  };
  app.post('/api/v1/schedules', (req, res) =>
    res
      .status(201)
      .json(schedules.create(req.user!.id, validateSchedule(req), deps.now?.() ?? Date.now())),
  );
  app.patch('/api/v1/schedules/:id', (req, res) =>
    res.json(
      schedules.update(
        req.user!.id,
        param(req, 'id'),
        validateSchedule(req),
        deps.now?.() ?? Date.now(),
      ),
    ),
  );
  app.delete('/api/v1/schedules/:id', (req, res) => {
    schedules.cancel(req.user!.id, param(req, 'id'));
    res.json({ ok: true });
  });
  return { schedules };
}
