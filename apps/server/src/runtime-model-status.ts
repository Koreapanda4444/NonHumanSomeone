import type { Engine } from '../../../packages/core/src/engine.js';
import { ModelCatalog } from '../../../packages/core/src/models.js';
import { ModelRoutes } from '../../../packages/core/src/model-routing.js';
import type { Repository } from '../../../packages/core/src/ports.js';
import { TaskRouter } from '../../../packages/providers/src/task-router.js';
/** Configured default route only; inspecting it performs no provider request. */
export function runtimeModelStatus(engine: Engine, store: Repository) {
  try {
    const provider = engine.provider;
    if (provider instanceof TaskRouter) {
      new ModelCatalog(store).syncText(provider.primary);
      const entry = new ModelRoutes(store).resolve('text');
      if (!entry) throw Error('No text route');
      return {
        provider: entry.provider,
        model: entry.modelId,
        modelRouteAvailable: true,
        vision: entry.vision,
      };
    }
    return {
      provider: provider.name,
      model: provider.modelId ?? provider.name,
      modelRouteAvailable: true,
      vision: provider.supportsVision === true,
    };
  } catch {
    return {
      provider: 'unavailable',
      model: 'unavailable',
      modelRouteAvailable: false,
      vision: false,
    };
  }
}
