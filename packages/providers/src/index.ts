import type { TextProvider } from '../../core/src/types.js';
import { MockProvider } from './mock.js';
import { OpenAIProvider } from './openai.js';
import { GeminiProvider } from './gemini.js';
import { OpenRouterProvider } from './openrouter.js';
import type { Fetch } from './http.js';
export function createProvider(
  config: {
    provider: 'mock' | 'openai' | 'gemini' | 'openrouter';
    apiKey?: string;
    model: string;
    vision?: boolean;
  },
  transport?: Fetch,
): TextProvider {
  if (config.provider === 'mock') return new MockProvider();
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
