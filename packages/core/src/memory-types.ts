import { z } from 'zod';
export const memoryTypeSchema = z.enum([
  'fact',
  'preference',
  'event',
  'schedule',
  'conversation',
  'joint',
  'correction',
]);
export type MemoryType = z.infer<typeof memoryTypeSchema>;
export function memoryType(value: {
  memoryType?: MemoryType;
  kind: string;
  summaryType?: string;
}): MemoryType {
  return (
    value.memoryType ??
    (value.summaryType === 'joint'
      ? 'joint'
      : value.summaryType === 'dialogue'
        ? 'conversation'
        : value.kind === 'episode'
          ? 'event'
          : 'fact')
  );
}
