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
    res.json(service.grant(req.user!.id, param(req, 'id'), input.identityId, input.active));
  });
}
