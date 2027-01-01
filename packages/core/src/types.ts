import { conversationPreferenceSchema } from './conversation-preferences.js';
import { z } from 'zod';
export const platformSchema = z.enum(['web', 'discord', 'instagram']);
export type Platform = z.infer<typeof platformSchema>;
export const incomingSchema = z
  .object({
    eventId: z.string().min(1).max(200),
    sourceEventIds: z.array(z.string().min(1).max(200)).max(100).optional(),
    platform: platformSchema,
    accountId: z.string().min(1),
    roomId: z.string().min(1),
    threadId: z.string().optional(),
    guildId: z.string().optional(),
    senderId: z.string().min(1),
    replyTo: z.string().optional(),
    occurredAt: z.number().finite(),
    conversation: conversationPreferenceSchema.optional(),
    imageConfirmed: z.boolean().default(false),
    regeneratedFrom: z.string().optional(),
    attachmentIssues: z
      .array(z.object({ index: z.number().int().min(0), reason: z.string().max(300) }))
      .max(6)
      .optional(),
    kind: z.enum(['message', 'command', 'reaction', 'audio', 'system']).default('message'),
    text: z.string().max(20000).default(''),
    attachments: z
      .array(z.object({ id: z.string(), mime: z.string() }))
      .max(5)
      .default([]),
    replyToBot: z.boolean().default(false),
    otherTarget: z.boolean().default(false),
    direct: z.boolean().default(true),
    mentioned: z.boolean().default(false),
    mentionTargets: z.array(z.string()).max(100).optional(),
    replyAuthorId: z.string().optional(),
    bot: z.boolean().default(false),
  })
  .strict();
export type IncomingEvent = z.infer<typeof incomingSchema>;
export type Rating = 0 | 12 | 15 | 17;
export interface Message {
  id: string;
  roomId: string;
  senderId: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  segment: string;
  rating: Rating;
  deleted?: boolean;
  expiresAt: number;
  replyTo?: string;
}
export interface TurnContext {
  actorId: string;
  scopeId: string;
  characterId: string;
  revision: number;
  policy: Rating;
  readableScopes: string[];
  recentTurns: Message[];
  memories: { id: string; text: string }[];
  state: Record<string, number>;
  budget: number;
}
export interface Decision {
  classificationCalled?: boolean;
  behavior?: import('./response-behavior.js').ResponseBehavior;
  score?: number;
  action: 'ignore' | 'react' | 'reply' | 'image' | 'audio' | 'command';
  reasonCode: string;
  expiresAt?: number;
}
export interface OutgoingAction {
  actionId: string;
  sourceEventId: string;
  destination: { platform: Platform; accountId: string; roomId: string; threadId?: string };
  replyTo?: string;
  kind: 'text' | 'image' | 'audio' | 'reaction';
  payloadRef: string;
  policyVersion: number;
}
export interface DeliveryResult {
  actionId: string;
  status: 'sent' | 'failed' | 'unknown' | 'cancelled';
  remoteId?: string;
  reasonCode?: string;
}
export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };
export const eventKey = (e: IncomingEvent) => JSON.stringify([e.platform, e.accountId, e.eventId]);
export const roomKey = (e: IncomingEvent) =>
  JSON.stringify([e.platform, e.accountId, e.roomId, e.threadId ?? '']);
export interface ModelContext {
  requestId?: string;
  actorId?: string;
  roomId?: string;
  characterId?: string;
  revision?: number;
  models?: import('./model-routing.js').CharacterModels;
  temporary?: boolean;
  sourceIds?: string[];
  memoryIds?: string[];
  segment?: string;
  policyVersion?: number;
  cap?: Rating;
  identityId?: string;
}
export interface ModelInput {
  streaming?: boolean;
  onStreamProgress?: (progress: {
    chunks: number;
    characters: number;
    state: 'receiving' | 'checking';
  }) => void;
  purpose?: 'text' | 'classification' | 'summary' | 'extraction';
  context?: ModelContext;
  budget?: import('./budgets.js').UsageReservation;
  allowed?: () => boolean;
  attempts?: { used: number; limit: number; stopOnTransient?: boolean; outputStarted?: boolean };
  deliveryStarted?: () => boolean;
  system: string;
  messages: {
    role: 'user' | 'assistant';
    content: string;
    senderId?: string;
    sourceId?: string;
    pinned?: boolean;
  }[];
  maxTokens: number;
  signal?: AbortSignal;
  media?: { mime: string; data: string }[];
}
export interface ModelChunk {
  sequence: number;
  text: string;
}
export interface ModelOutput {
  text: string;
  tokens: number;
  incomplete?: boolean;
  streamed?: boolean;
  usage?: import('./usage.js').UsageObservation;
  routing?: { provider: string; model: string; fallback: boolean; attempts: number };
  contextReferences?: { summaryIds: string[]; sourceIds: string[] };
}
export interface TextProvider {
  name: string;
  modelId?: string;
  supportsVision?: boolean;
  supportsStreaming?: boolean;
  capabilities?(context?: ModelContext): {
    vision: boolean;
    stream: boolean;
    contextTokens: number;
    maxOutputTokens: number;
  };
  clearRoom?(roomId: string): void;
  stream?(input: ModelInput): AsyncGenerator<ModelChunk, ModelOutput>;
  generate(input: ModelInput): Promise<ModelOutput>;
}
