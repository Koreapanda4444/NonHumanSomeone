import type { Express } from 'express';
import { operationsOverview } from '../../../packages/core/src/operations-overview.js';
import { owner, type AppDependencies } from './app.js';
export function registerOperations(app: Express, deps: AppDependencies) {
  app.get('/api/v1/admin/overview', owner, (req, res) =>
    res.json(operationsOverview(deps.store, req.user!.id, req.query, deps.now?.() ?? Date.now())),
  );
}
