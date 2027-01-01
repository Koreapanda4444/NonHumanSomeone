import { timezoneSchema } from '../../../packages/core/src/timezones.js';
import { compatibleEndpointSchema } from '../../../packages/core/src/compatible-models.js';
import { localEndpointSchema } from '../../../packages/core/src/local-models.js';
import { z } from 'zod';
const positive = z.coerce.number().int().positive();
const schema = z.object({
  SERVER_TIMEZONE: timezoneSchema.default('UTC'),
  PORT: positive.max(65535).default(3000),
  HOST: z.string().default('127.0.0.1'),
  DATA_DIR: z.string().default('.data'),
  TEXT_PROVIDER: z
    .enum(['mock', 'openai', 'gemini', 'openrouter', 'ollama', 'openai-compatible'])
    .default('mock'),
  TEXT_VISION: z.enum(['true', 'false']).default('false'),
  OLLAMA_ENDPOINT: localEndpointSchema.default('http://127.0.0.1:11434'),
  COMPATIBLE_ENDPOINT: compatibleEndpointSchema.optional(),
  COMPATIBLE_STREAM: z.enum(['true', 'false']).default('false'),
  DAILY_CALLS: positive.default(100),
  MAX_TOKENS: positive.max(16384).default(700),
  HISTORY_LIMIT: z.coerce.number().int().min(0).max(100).default(20),
  MEMORY_TTL_DAYS: z.coerce.number().min(0).max(3650).default(30),
  REPLY_STYLE: z.enum(['short', 'normal', 'rich']).default('normal'),
  AGE_RELATION: z.enum(['up', 'same', 'down']).default('same'),
});
export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = schema.parse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));
  const errors: Record<string, string> = {};
  const key = (name: string) => {
    const v = env[name]?.trim();
    return v && !/^(replace|your-|missing|placeholder)/i.test(v) ? v : undefined;
  };
  const provider = config.TEXT_PROVIDER;
  const apiKey =
    provider === 'mock' || provider === 'ollama'
      ? undefined
      : key(
          provider === 'openai-compatible'
            ? 'COMPATIBLE_API_KEY'
            : `${provider.toUpperCase()}_API_KEY`,
        );
  const model =
    provider === 'mock'
      ? 'mock'
      : env[
          provider === 'openai-compatible' ? 'COMPATIBLE_MODEL' : `${provider.toUpperCase()}_MODEL`
        ];
  if (
    provider !== 'mock' &&
    ((!apiKey && !['ollama', 'openai-compatible'].includes(provider)) ||
      !model ||
      (provider === 'openai-compatible' && !config.COMPATIBLE_ENDPOINT))
  )
    throw Error('Selected text provider requires its own API key and model');
  const discord = key('DISCORD_BOT_TOKEN');
  const ig = [
    key('META_APP_SECRET'),
    key('META_VERIFY_TOKEN'),
    key('META_ACCESS_TOKEN'),
    key('INSTAGRAM_ACCOUNT_ID'),
    key('META_GRAPH_VERSION'),
  ];
  if (ig.some(Boolean) && !ig.every(Boolean))
    errors.instagram = 'Incomplete Instagram configuration';
  return {
    ...config,
    provider,
    compatibleEndpoint: config.COMPATIBLE_ENDPOINT,
    compatibleStream: config.COMPATIBLE_STREAM === 'true',
    ollamaEndpoint: config.OLLAMA_ENDPOINT,
    vision: config.TEXT_VISION === 'true',
    apiKey,
    model: model!,
    discord,
    instagram: ig.every(Boolean),
    errors,
  };
}
export type Config = ReturnType<typeof loadConfig>;
