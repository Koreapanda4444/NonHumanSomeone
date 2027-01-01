import { z } from 'zod';
import type { Repository } from './ports.js';
import type { TextProvider } from './types.js';
export const modelTaskSchema = z.enum([
  'text',
  'classification',
  'summary',
  'extraction',
  'image',
  'stt',
  'tts',
  'embedding',
]);
export type ModelTask = z.infer<typeof modelTaskSchema>;
export const modelProviderSchema = z.enum([
  'mock',
  'openai',
  'gemini',
  'openrouter',
  'ollama',
  'openai-compatible',
]);
export const modelEntrySchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,63}$/)
      .refine((v) => !['local', 'inherit'].includes(v), 'Reserved route name'),
    provider: modelProviderSchema,
    modelId: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[-\w./:]+$/),
    family: z.enum(['text', 'image', 'speech', 'embedding']),
    tasks: z.array(modelTaskSchema).min(1).max(8),
    vision: z.boolean().default(false),
    stream: z.boolean().default(false),
    contextTokens: z.number().int().min(256).max(2000000).default(8192),
    maxOutputTokens: z.number().int().min(1).max(16384).default(700),
    enabled: z.boolean().default(true),
  })
  .strict()
  .superRefine((m, ctx) => {
    const allowed = {
      text: ['text', 'classification', 'summary', 'extraction'],
      image: ['image'],
      speech: ['stt', 'tts'],
      embedding: ['embedding'],
    }[m.family];
    if (
      new Set(m.tasks).size !== m.tasks.length ||
      m.tasks.some((t) => !allowed.includes(t)) ||
      (m.vision && m.family !== 'text') ||
      (m.stream && m.family !== 'text')
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Task or capability is unsupported by the model family',
      });
    if (
      (m.provider === 'ollama' && !['text', 'embedding'].includes(m.family)) ||
      (m.provider === 'openai-compatible' && m.family !== 'text') ||
      (m.provider === 'openrouter' && m.family !== 'text')
    )
      ctx.addIssue({ code: 'custom', message: 'Adapter does not support this model family' });
  });
export type ModelEntry = z.infer<typeof modelEntrySchema>;
export class ModelCatalog {
  constructor(readonly store: Repository) {}
  list() {
    return this.store
      .list<{ id: string; value: unknown }>('settings')
      .filter((r) => r.id.startsWith('model-catalog:'))
      .map((r) => modelEntrySchema.parse(r.value))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  get(id: string) {
    const row = this.store.get<{ id: string; value: unknown }>('settings', 'model-catalog:' + id);
    if (!row) throw Error('Model is not registered');
    return modelEntrySchema.parse(row.value);
  }
  put(value: unknown, runtime = false) {
    const entry = modelEntrySchema.parse(value);
    if (entry.id.startsWith('runtime-') && !runtime)
      throw Error('Runtime catalog entries follow server provider settings');
    this.store.put('settings', { id: 'model-catalog:' + entry.id, value: entry });
    return entry;
  }
  require(id: string, task: ModelTask) {
    const entry = this.get(id);
    if (!entry.enabled || !entry.tasks.includes(task))
      throw Error('Selected model does not support requested task');
    return entry;
  }
  syncText(provider: TextProvider) {
    const name = modelProviderSchema.safeParse(provider.name);
    if (!name.success) return;
    this.put(
      {
        id: 'runtime-text',
        provider: name.data,
        modelId: provider.modelId ?? provider.name,
        family: 'text',
        tasks: ['text', 'classification', 'summary', 'extraction'],
        vision: provider.supportsVision === true,
        stream: provider.supportsStreaming === true,
      },
      true,
    );
  }
}
