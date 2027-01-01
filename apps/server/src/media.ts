import { z } from 'zod';
import { roomAccess } from './rooms.js';
import { tracked } from './app.js';
import express, { type Express } from 'express';
import type { AppDependencies } from './app.js';
import { ApiError } from './app.js';
import { param } from './rooms.js';
export function registerMedia(app: Express, deps: AppDependencies) {
  app.get('/api/v1/rooms/:id/media', (req, res) => {
    if (!deps.media) throw new ApiError(503, 'Media unavailable');
    const room = roomAccess(deps, req, param(req, 'id'));
    const query = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(50).default(20),
      })
      .parse(req.query);
    res.json(deps.media.list(req.user!.id, room.id, query.page, query.pageSize));
  });
  app.patch('/api/v1/media/:id', (req, res) => {
    if (!deps.media) throw new ApiError(503, 'Media unavailable');
    const { expiresAt } = z.object({ expiresAt: z.number().finite() }).strict().parse(req.body);
    res.json(deps.media.setExpiry(req.user!.id, param(req, 'id'), expiresAt));
  });
  app.post(
    '/api/v1/media',
    express.raw({ type: () => true, limit: '10mb' }),
    tracked(deps, async (req, res) => {
      if (!deps.media) throw new ApiError(503, 'Media unavailable');
      if (!Buffer.isBuffer(req.body)) throw new ApiError(400, 'Binary file required');
      const roomId = req.get('X-Room-ID') ?? '',
        mime = (req.get('Content-Type') ?? '').split(';')[0]!,
        name = decodeURIComponent(req.get('X-File-Name') ?? 'file');
      let disconnected = false;
      res.on('close', () => {
        if (!res.writableEnded) disconnected = true;
      });
      const media = await deps.media.create(req.user!.id, roomId, req.body, mime, name);
      if (disconnected || deps.signal?.aborted) {
        await deps.media.delete(req.user!.id, media.id);
        return;
      }
      res.status(201).json(deps.media.publicMetadata(media));
    }),
  );
  app.get(
    '/api/v1/media/:id',
    tracked(deps, async (req, res) => {
      if (!deps.media) throw new ApiError(503, 'Media unavailable');
      try {
        const { media, bytes } = await deps.media.read(req.user!.id, param(req, 'id'));
        res
          .set({
            'Content-Type': media.mime,
            'Content-Disposition': `${media.mime.startsWith('image/') ? 'inline' : 'attachment'}; filename="${media.id}"`,
            'Cache-Control': 'no-store',
          })
          .send(bytes);
      } catch {
        throw new ApiError(404, 'Media unavailable');
      }
    }),
  );
  app.delete(
    '/api/v1/media/:id',
    tracked(deps, async (req, res) => {
      if (!deps.media) throw new ApiError(503, 'Media unavailable');
      await deps.media.delete(req.user!.id, param(req, 'id'));
      res.json({ ok: true });
    }),
  );
}
