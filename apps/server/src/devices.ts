import { Timezones, timezoneSchema } from '../../../packages/core/src/timezones.js';
import {
  ConversationPreferences,
  conversationPreferenceSchema,
} from '../../../packages/core/src/conversation-preferences.js';
import { z } from 'zod';
import { permissionChange } from '../../../packages/core/src/links.js';
import type { Express } from 'express';
import type { AppDependencies } from './app.js';
import { ApiError } from './app.js';
import { param, roomAccess } from './rooms.js';
import { ParticipationPreferences } from '../../../packages/core/src/participation-preferences.js';
import type { Session } from './auth.js';
export function registerDevices(app: Express, deps: AppDependencies) {
  app.get('/api/v1/rooms/:id/conversation/history', (req, res) => {
    const room = roomAccess(deps, req);
    res.json(deps.engine.interactionHistory(req.user!.id, room.id));
  });
  app.delete('/api/v1/rooms/:id/conversation/history', (req, res) => {
    const room = roomAccess(deps, req);
    res.json(deps.engine.interactionHistory(req.user!.id, room.id, true));
  });
  const conversational = new ConversationPreferences(deps.store);
  app.get('/api/v1/rooms/:id/conversation/preference', (req, res) =>
    res.json(conversational.snapshot(req.user!.id, roomAccess(deps, req))),
  );
  app.patch('/api/v1/rooms/:id/conversation/preference', (req, res) => {
    const room = roomAccess(deps, req),
      input = z
        .object({
          scope: z.enum(['room', 'private']).default('room'),
          value: conversationPreferenceSchema,
        })
        .strict()
        .parse(req.body);
    res.json(conversational.set(req.user!.id, room, input.value, input.scope));
  });
  app.delete('/api/v1/rooms/:id/conversation/preference', (req, res) => {
    const room = roomAccess(deps, req),
      scope = z.enum(['room', 'private']).parse(req.query.scope ?? 'room');
    conversational.clear(req.user!.id, room, scope);
    res.json(conversational.snapshot(req.user!.id, room));
  });
  const participation = new ParticipationPreferences(deps.store);
  app.get('/api/v1/rooms/:id/participation/preference', (req, res) => {
    const room = roomAccess(deps, req);
    res.json(participation.status(req.user!.id, room));
  });
  app.patch('/api/v1/rooms/:id/participation/preference', (req, res) => {
    const room = roomAccess(deps, req);
    const input = z
      .object({
        automatic: z.boolean().optional(),
        scope: z.enum(['global', 'guild', 'room']).default('room'),
      })
      .strict()
      .parse(req.body);
    res.json(participation.set(req.user!.id, room, input.scope, input.automatic));
  });
  app.get('/api/v1/preferences', (req, res) =>
    res.json({
      ...new Timezones(deps.store).forActor(req.user!.id),
      rating:
        deps.store.get<{ id: string; value: number }>('settings', 'user-rating:' + req.user!.id)
          ?.value ?? 0,
    }),
  );
  app.patch('/api/v1/preferences', (req, res) => {
    const input = z
      .object({
        rating: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(17)]).optional(),
        timezone: timezoneSchema.nullable().optional(),
      })
      .strict()
      .parse(req.body);
    if (input.rating !== undefined)
      deps.store.put('settings', { id: 'user-rating:' + req.user!.id, value: input.rating });
    if (input.timezone !== undefined)
      new Timezones(deps.store).setActor(req.user!.id, input.timezone);
    permissionChange(deps.store);
    res.json(input);
  });
  app.get('/api/v1/sessions', (req, res) =>
    res.json(
      deps.store
        .list<Session>('sessions')
        .filter((s) => s.userId === req.user!.id)
        .map((s) => ({
          id: s.id,
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
          current: s.id === req.sessionId,
        })),
    ),
  );
  app.delete('/api/v1/sessions/:id', (req, res) => {
    const s = deps.store.get<Session>('sessions', param(req, 'id'));
    if (!s || s.userId !== req.user!.id) throw new ApiError(404, 'Session not found');
    deps.store.remove('sessions', s.id);
    deps.engine.clearTemporary(req.user!.id);
    deps.media?.clearTemporary(req.user!.id);
    if (s.id === req.sessionId) res.clearCookie('nhs', { path: '/' });
    res.json({ ok: true, current: s.id === req.sessionId });
  });
}
