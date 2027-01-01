import { CompatibleProvider } from './compatible.js';
import {
  compatibleConnection,
  compatibleConnectionSchema,
} from '../../core/src/compatible-models.js';
import { OllamaProvider } from './ollama.js';
import { ollamaConnection, ollamaConnectionSchema } from '../../core/src/local-models.js';
import type { Repository } from '../../core/src/ports.js';
import type { TextProvider } from '../../core/src/types.js';
import { MockProvider } from './mock.js';
import { OpenAIProvider } from './openai.js';
import { GeminiProvider } from './gemini.js';
import { OpenRouterProvider } from './openrouter.js';
import type { Fetch } from './http.js';
export function createProvider(
  config: {
    provider: 'mock' | 'openai' | 'gemini' | 'openrouter' | 'ollama' | 'openai-compatible';
    compatibleEndpoint?: string;
    compatibleStream?: boolean;
    ollamaEndpoint?: string;
    apiKey?: string;
    model: string;
    vision?: boolean;
  },
  transport?: Fetch,
  store?: Repository,
): TextProvider {
  if (config.provider === 'mock') return new MockProvider();
  if (config.provider === 'openai-compatible')
    return new CompatibleProvider(
      compatibleConnectionSchema.parse({
        endpoint: config.compatibleEndpoint,
        model: config.model,
        stream: config.compatibleStream ?? false,
      }),
      config.apiKey,
      transport,
      store ? () => compatibleConnection(store) : undefined,
    );
  if (config.provider === 'ollama')
    return new OllamaProvider(
      ollamaConnectionSchema.parse({
        endpoint: config.ollamaEndpoint,
        model: config.model,
        vision: config.vision ?? false,
      }),
      transport,
      store ? () => ollamaConnection(store) : undefined,
    );
  if (!config.apiKey) throw Error('Provider key missing');
  switch (config.provider) {
    case 'openai':
      return new OpenAIProvider(config.apiKey, config.model, transport, config.vision ?? false);
    case 'gemini':
      return new GeminiProvider(config.apiKey, config.model, transport, config.vision ?? false);
    case 'openrouter':
      return new OpenRouterProvider(config.apiKey, config.model, transport, config.vision ?? false);
  }
}
