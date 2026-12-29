import { tracked } from './app.js';
import express, { type Express } from 'express';
import type { AppDependencies } from './app.js';
import { ApiError } from './app.js';
import { param } from './rooms.js';
export function registerMedia(app: Express, deps: AppDependencies) {
  app.post(
    '/api/v1/media',
    express.raw({ type: () => true, limit: '10mb' }),
    tracked(deps, async (req, res) => {
      if (!deps.media) throw new ApiError(503, 'Media unavailable');
      if (!Buffer.isBuffer(req.body)) throw new ApiError(400, 'Binary file required');
      const roomId = req.get('X-Room-ID') ?? '',
        mime = (req.get('Content-Type') ?? '').split(';')[0]!,
        name = decodeURIComponent(req.get('X-File-Name') ?? 'file');
      const media = await deps.media.create(req.user!.id, roomId, req.body, mime, name);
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
