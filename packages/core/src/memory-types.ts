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
export function memoryEvidence(
  value: {
    sourceIds: string[];
    importance?: number;
    confidence?: number;
    confidenceReason?: string;
    confirmedAt?: number;
    createdAt: number;
    status: string;
    kind: string;
  },
  now: number,
) {
  return {
    sourceCount: value.sourceIds.length,
    importance: value.importance ?? 50,
    sourceConfidence: value.confidence ?? (value.status === 'approved' ? 75 : 40),
    confidenceReason:
      value.confidenceReason ??
      (value.status === 'approved' ? 'confirmed_legacy_source' : 'unreviewed_candidate'),
    confirmedAt: value.confirmedAt ?? null,
    ageMs: Math.max(0, now - value.createdAt),
    inference: value.kind === 'inference',
  };
}
