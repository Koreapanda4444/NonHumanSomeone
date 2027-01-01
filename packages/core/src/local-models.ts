import { z } from 'zod';
import type { Repository } from './ports.js';
export const localEndpointSchema = z
  .string()
  .url()
  .refine((value) => {
    const u = new URL(value);
    return (
      ['http:', 'https:'].includes(u.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) &&
      !u.username &&
      !u.password &&
      u.pathname === '/' &&
      !u.search &&
      !u.hash
    );
  }, 'Use a credential-free loopback model server URL');
export const ollamaConnectionSchema = z
  .object({
    endpoint: localEndpointSchema.default('http://127.0.0.1:11434'),
    model: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[-\w./:]+$/)
      .refine((v) => !/(?:[:\-]cloud)$/i.test(v), 'Cloud models are not local models')
      .default('gemma3:4b'),
    vision: z.boolean().default(false),
  })
  .strict();
export type OllamaConnection = z.infer<typeof ollamaConnectionSchema>;
export const ollamaConnection = (store: Repository) =>
  ollamaConnectionSchema.parse(
    store.get<{ id: string; value: unknown }>('settings', 'ollama-connection')?.value ?? {},
  );
