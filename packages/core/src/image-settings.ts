import { z } from 'zod';
import { imageOptionsSchema, type ImageCapabilities } from './image-request.js';
export const imageConfigurationSchema = imageOptionsSchema
  .extend({
    provider: z.enum(['disabled', 'openai', 'gemini']),
    model: z.string().max(160),
    dailyLimit: z.number().int().min(1).max(1000),
  })
  .strict();
export type ImageConfiguration = z.infer<typeof imageConfigurationSchema>;
export interface ImageSettingsView {
  current: ImageConfiguration;
  providers: {
    name: 'openai' | 'gemini';
    configured: boolean;
    model: string;
    capabilities: ImageCapabilities;
  }[];
}
export interface ImageManagement {
  read(): ImageSettingsView;
  update(value: unknown): ImageSettingsView;
}
