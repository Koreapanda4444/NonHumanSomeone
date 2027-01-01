import type { Repository } from '../../../packages/core/src/ports.js';
import type { Config } from './config.js';
import { createProvider } from '../../../packages/providers/src/index.js';
import { TaskRouter } from '../../../packages/providers/src/task-router.js';
import { ollamaConnection } from '../../../packages/core/src/local-models.js';
import { compatibleConnection } from '../../../packages/core/src/compatible-models.js';
import type { Fetch } from '../../../packages/providers/src/http.js';
export function configuredModels(
  store: Repository,
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
  transport?: Fetch,
) {
  const primary = createProvider(config, transport, store);
  return new TaskRouter(
    store,
    primary,
    (entry) => {
      const compatible = compatibleConnection(store);
      return createProvider(
        {
          provider: entry.provider,
          model: entry.modelId,
          vision: entry.vision,
          apiKey:
            entry.provider === 'openai-compatible'
              ? env.COMPATIBLE_API_KEY
              : env[entry.provider.toUpperCase() + '_API_KEY'],
          ollamaEndpoint: ollamaConnection(store).endpoint,
          compatibleEndpoint: compatible?.endpoint,
          compatibleStream: entry.stream,
        },
        transport,
      );
    },
    config.DAILY_CALLS,
  );
}
