import { tracked } from './app.js';
import type { Express } from 'express';
import { owner, ApiError, type AppDependencies } from './app.js';
import { param } from './rooms.js';
export function registerBackups(app: Express, deps: AppDependencies) {
  app.get(
    '/api/v1/admin/backups',
    owner,
    tracked(deps, async (_req, res) => {
      if (!deps.backups) {
        res.json({ enabled: false, items: [] });
        return;
      }
      res.json({
        enabled: true,
        retentionDays: 7,
        items: (await deps.backups.list()).map((b) => ({
          id: b.id,
          createdAt: b.createdAt,
          files: b.files.length,
          journalStart: b.journalStart,
          journalEnd: b.journalEnd,
        })),
      });
    }),
  );
  app.post(
    '/api/v1/admin/backups',
    owner,
    tracked(deps, async (_req, res) => {
      if (!deps.backups) throw new ApiError(503, 'Backup service unavailable');
      const b = await deps.backups.create();
      res.status(201).json({ id: b.id, createdAt: b.createdAt, files: b.files.length });
    }),
  );
  app.post(
    '/api/v1/admin/backups/:id/verify',
    owner,
    tracked(deps, async (req, res) => {
      if (!deps.backups) throw new ApiError(503, 'Backup service unavailable');
      const verified = await deps.backups.verify(param(req, 'id'));
      res.json({
        verified: true,
        files: verified.manifest.files.length,
        restrictionsAfterSnapshot: verified.replay.length,
        restoreRequiresStoppedService: true,
        externalDeliveryAfterRestore: false,
      });
    }),
  );
}
