import { z } from 'zod';
import type { Repository } from './ports.js';
export const compatibleEndpointSchema = z
  .string()
  .url()
  .refine((value) => {
    const u = new URL(value);
    return (
      (u.protocol === 'https:' ||
        (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash
    );
  }, 'Use an explicit HTTPS API base URL or a loopback HTTP URL, without credentials or query parameters');
export const compatibleConnectionSchema = z
  .object({
    endpoint: compatibleEndpointSchema,
    model: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[-\w./:]+$/),
    stream: z.boolean().default(false),
  })
  .strict();
export type CompatibleConnection = z.infer<typeof compatibleConnectionSchema>;
export const compatibleConnection = (store: Repository) => {
  const row = store.get<{ id: string; value: unknown }>('settings', 'compatible-connection');
  return row ? compatibleConnectionSchema.parse(row.value) : undefined;
};
