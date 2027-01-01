import { z } from 'zod';
import { ModelCatalog, type ModelEntry } from './models.js';
import type { Repository } from './ports.js';
export const textTaskSchema = z.enum(['text', 'classification', 'summary', 'extraction']);
export type TextTask = z.infer<typeof textTaskSchema>;
const alias = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const characterModelsSchema = z
  .object({
    text: alias.optional(),
    classification: alias.optional(),
    summary: alias.optional(),
    extraction: alias.optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.text !== 'local' && v.classification !== 'local' && !Object.values(v).includes('inherit'),
    'Text and classification require a model',
  );
export const defaultModelsSchema = z
  .object({
    text: alias.default('runtime-text'),
    classification: alias.default('inherit'),
    summary: alias.default('local'),
    extraction: alias.default('local'),
  })
  .strict()
  .refine(
    (v) =>
      v.text !== 'local' &&
      v.text !== 'inherit' &&
      v.classification !== 'local' &&
      v.summary !== 'inherit' &&
      v.extraction !== 'inherit',
    'Invalid task defaults',
  );
export type CharacterModels = z.infer<typeof characterModelsSchema>;
export class ModelRoutes {
  constructor(readonly store: Repository) {}
  defaults() {
    return defaultModelsSchema.parse(
      this.store.get<{ id: string; value: unknown }>('settings', 'model-routes')?.value ?? {},
    );
  }
  validate(value: CharacterModels) {
    const own = characterModelsSchema.parse(value);
    for (const [task, id] of Object.entries(own))
      if (id !== 'local') new ModelCatalog(this.store).require(id, task as TextTask);
    return own;
  }
  setDefaults(value: unknown) {
    const next = defaultModelsSchema.parse(value);
    for (const task of ['text', 'classification', 'summary', 'extraction'] as const) {
      const id = next[task];
      if (id !== 'local' && id !== 'inherit') new ModelCatalog(this.store).require(id, task);
    }
    this.store.put('settings', { id: 'model-routes', value: next });
    return next;
  }
  alias(task: TextTask, models: CharacterModels = {}) {
    const defaults = this.defaults(),
      own = characterModelsSchema.parse(models),
      id = own[task] ?? defaults[task];
    return id === 'inherit' ? (own.text ?? defaults.text) : id;
  }
  resolve(task: TextTask, models: CharacterModels = {}): ModelEntry | undefined {
    const id = this.alias(task, models);
    return id === 'local' ? undefined : new ModelCatalog(this.store).require(id, task);
  }
}
