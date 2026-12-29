import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Repository, Room } from '../../core/src/ports.js';
import { CharacterCatalog } from '../../core/src/characters.js';
import { ceiling, classify } from '../../core/src/policy.js';
import { incomingSchema, roomKey } from '../../core/src/types.js';
import type { Turn } from '../../core/src/engine.js';
const target = z
  .object({
    platform: z.enum(['web', 'discord', 'instagram']),
    accountId: z.string().min(1).optional(),
    externalRoomId: z.string().min(1).optional(),
    externalUserId: z.string().min(1).optional(),
    roomId: z.string().min(1).optional(),
    characterId: z.string().default('heesu'),
    name: z.string().max(100).default('이전 개인 대화'),
    deliveryConfirmed: z.boolean().default(false),
  })
  .strict();
export const mappingSchema = z
  .object({
    ownerId: z.string().optional(),
    ownerName: z.string().optional(),
    includeMessages: z.boolean().default(false),
    includeGuildSettings: z.boolean().default(false),
    replaceGuildSettings: z.boolean().default(false),
    ttlDays: z.number().min(1).max(3650).default(30),
    rooms: z.record(z.string(), target).default({}),
  })
  .strict();
export type Mapping = z.input<typeof mappingSchema>;
export interface LegacyInput {
  state: Record<string, unknown>;
  settings?: Record<string, unknown>;
}
interface ImportRecord {
  id: string;
  sourceHash: string;
  mappingHash: string;
  appliedAt: number;
}
interface PlannedRoom {
  room: Room;
  turns: Turn[];
  sequenceKey: string;
  counter: number;
}
export interface ImportPlan {
  id: string;
  ownerId: string;
  sourceHash: string;
  mappingHash: string;
  alreadyApplied: boolean;
  rooms: PlannedRoom[];
  settings: {
    id: string;
    disabled?: boolean;
    style?: string;
    images?: boolean;
    relation?: string;
  }[];
  convertible: number;
  skipped: number;
  conflicts: number;
  reasons: { key: string; reason: string; count: number }[];
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => JSON.stringify(k) + ':' + canonical(v))
        .join(',') +
      '}'
    );
  return JSON.stringify(value) ?? 'null';
}
const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
export class LegacyMigration {
  constructor(
    readonly store: Repository,
    private now = () => Date.now(),
  ) {}
  preview(input: LegacyInput, rawMapping: Mapping): ImportPlan {
    const mapping = mappingSchema.parse(rawMapping),
      sourceHash = hash(input),
      mappingHash = hash(mapping);
    const owner = mapping.ownerId
      ? this.store.get<{ id: string; name: string }>('users', mapping.ownerId)
      : this.store
          .list<{ id: string; name: string }>('users')
          .find((u) => u.name === mapping.ownerName);
    const plan: ImportPlan = {
      id: 'legacy:' + sourceHash + ':' + mappingHash,
      ownerId: owner?.id ?? '',
      sourceHash,
      mappingHash,
      alreadyApplied: false,
      rooms: [],
      settings: [],
      convertible: 0,
      skipped: 0,
      conflicts: 0,
      reasons: [],
    };
    const note = (key: string, reason: string, count = 1, conflict = false) => {
      plan.reasons.push({ key, reason, count });
      if (conflict) plan.conflicts += count;
      else plan.skipped += count;
    };
    if (!owner) {
      note('owner', 'Existing destination owner must be identified explicitly', 1, true);
      return plan;
    }
    if (this.store.get('imports', plan.id)) {
      plan.alreadyApplied = true;
      return plan;
    }
    const catalog = new CharacterCatalog(this.store);
    for (const [key, raw] of Object.entries(input.state)) {
      const destination = mapping.rooms[key];
      if (!destination) {
        note(key, 'No explicit owner and destination mapping');
        continue;
      }
      if (!mapping.includeMessages) {
        note(key, 'Conversation import was not selected');
        continue;
      }
      if (typeof raw === 'string') {
        note(key, 'Opaque provider reference has no recoverable conversation text');
        continue;
      }
      const parsed = z
        .object({
          messages: z
            .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() }))
            .optional(),
          previousResponseId: z.string().optional(),
          memoryUpdatedAt: z.string().optional(),
          lastInteractionAt: z.string().optional(),
          lastProactiveAt: z.string().optional(),
        })
        .safeParse(raw);
      if (!parsed.success) {
        note(key, 'Invalid legacy record');
        continue;
      }
      const record = parsed.data;
      if (record.previousResponseId)
        note(key, 'Provider reference omitted; it is not conversation text');
      const messages = record.messages ?? [];
      if (!messages.length) {
        note(key, 'No local message text');
        continue;
      }
      const match =
        key.match(/^discord:dm:([^:]+)$/) ??
        key.match(/^instagram:([^:]+)$/) ??
        key.match(/^discord:guild:[^:]+:[^:]+:([^:]+)$/);
      if (!match) {
        note(key, 'Unknown legacy identity scope', messages.length);
        continue;
      }
      if (!destination.externalUserId || destination.externalUserId !== match[1]) {
        note(key, 'Source author ownership mapping is missing or mismatched', messages.length);
        continue;
      }
      if (key.startsWith('discord:guild:') && destination.platform !== 'web') {
        note(
          key,
          'Author-scoped public history must use a separate private Web archive',
          messages.length,
        );
        continue;
      }
      if (
        destination.platform !== 'web' &&
        (!destination.accountId || !destination.externalRoomId)
      ) {
        note(key, 'Receiving account and exact destination are required', messages.length);
        continue;
      }
      const at = Date.parse(record.memoryUpdatedAt ?? record.lastInteractionAt ?? '');
      if (!Number.isFinite(at) || at > this.now()) {
        note(key, 'Original timestamp is missing or invalid', messages.length);
        continue;
      }
      const expiresAt = at + mapping.ttlDays * 86400000;
      if (expiresAt <= this.now()) {
        note(key, 'Original retention has expired', messages.length);
        continue;
      }
      let character;
      try {
        character = catalog.get(destination.characterId);
      } catch {
        note(key, 'Unknown destination character', 1, true);
        continue;
      }
      if (!character.active) {
        note(key, 'Inactive destination character', 1, true);
        continue;
      }
      const privateId = destination.roomId ?? 'legacy-' + hash([owner.id, key]).slice(0, 24);
      const event = incomingSchema.parse({
        platform: destination.platform,
        accountId: destination.accountId ?? 'local',
        roomId: destination.platform === 'web' ? privateId : destination.externalRoomId,
        senderId: destination.externalUserId,
        eventId: 'migration',
        occurredAt: at,
        text: '',
      });
      const roomId = destination.platform === 'web' ? privateId : roomKey(event);
      if (plan.rooms.some((entry) => entry.room.id === roomId)) {
        note(key, 'Multiple legacy scopes target the same private room', 1, true);
        continue;
      }
      const existing = this.store.get<Room>('rooms', roomId);
      if (
        existing &&
        (existing.ownerId !== owner.id ||
          existing.kind !== 'personal' ||
          existing.characterId !== character.id ||
          this.store.list<Turn>('turns').some((t) => t.roomId === roomId))
      ) {
        note(key, 'Destination already contains data or conflicts with ownership', 1, true);
        continue;
      }
      const cap = ceiling(
        character.rating,
        this.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
        this.store.get<{ id: string; value: number }>('settings', 'user-rating:' + owner.id)
          ?.value ?? 0,
      );
      const room: Room = existing ?? {
        id: roomId,
        name: destination.name,
        ownerId: owner.id,
        kind: 'personal',
        platform: destination.platform,
        accountId: event.accountId,
        externalRoomId: event.roomId,
        externalUserId: event.senderId,
        characterId: character.id,
        revision: character.revision,
        segment: 'import:' + plan.id,
        rating: cap,
        policyVersion: 1,
      };
      const turns: Turn[] = [];
      for (const [index, message] of messages.entries()) {
        const rating = classify(message.content);
        if (!message.content.trim() || rating === 'unsupported' || rating > cap) {
          note(key, 'Empty or out-of-range message omitted');
          continue;
        }
        turns.push({
          id: plan.id + ':' + hash(key).slice(0, 16) + ':' + index,
          sourceEventId: 'import:' + plan.id,
          roomId,
          role: message.role,
          senderId: message.role === 'user' ? event.senderId : character.id,
          actorId: message.role === 'user' ? owner.id : undefined,
          text: message.content,
          at,
          expiresAt,
          rating,
          segment: room.segment,
          sequence: index + 1,
          status:
            message.role === 'assistant' && !destination.deliveryConfirmed ? 'unknown' : 'sent',
          imported: true,
          timestampPrecision: 'record',
        } as Turn);
      }
      if (turns.length) {
        plan.rooms.push({
          room,
          turns,
          sequenceKey: 'sequence:' + roomKey(event),
          counter: Math.ceil(messages.length / 2),
        });
        plan.convertible += turns.length;
      }
    }
    if (mapping.includeGuildSettings && input.settings) {
      const guilds =
        input.settings.discordGuilds && typeof input.settings.discordGuilds === 'object'
          ? (input.settings.discordGuilds as Record<string, unknown>)
          : {};
      const disabled = Array.isArray(input.settings.disabledDiscordGuildIds)
        ? input.settings.disabledDiscordGuildIds.filter((v): v is string => typeof v === 'string')
        : [];
      for (const guildId of new Set([...Object.keys(guilds), ...disabled])) {
        const parsed = z
          .object({
            disabled: z.boolean().optional(),
            replyStyle: z.enum(['short', 'normal', 'rich']).optional(),
            imageGenerationEnabled: z.boolean().optional(),
            botPersonaAgeRelation: z.enum(['up', 'same', 'down']).optional(),
          })
          .safeParse(guilds[guildId] ?? {});
        if (!parsed.success) {
          note(guildId, 'Invalid guild settings');
          continue;
        }
        const p = parsed.data;
        const next = {
          id: 'discord-guild:' + guildId,
          ...(p.disabled !== undefined || disabled.includes(guildId)
            ? { disabled: p.disabled ?? true }
            : {}),
          ...(p.replyStyle ? { style: p.replyStyle } : {}),
          ...(p.imageGenerationEnabled !== undefined ? { images: p.imageGenerationEnabled } : {}),
          ...(p.botPersonaAgeRelation ? { relation: p.botPersonaAgeRelation } : {}),
        };
        const old = this.store.get('settings', next.id);
        if (old && !mapping.replaceGuildSettings && hash(old) !== hash(next)) {
          note(guildId, 'Existing guild settings need an explicit replacement choice', 1, true);
          continue;
        }
        plan.settings.push(next);
        plan.convertible++;
      }
    }
    return plan;
  }
  apply(input: LegacyInput, mapping: Mapping) {
    return this.store.transaction(() => {
      const plan = this.preview(input, mapping);
      if (plan.conflicts) throw Error('Resolve import conflicts before applying');
      if (plan.alreadyApplied) return { applied: 0, alreadyApplied: true, skipped: 0 };
      for (const entry of plan.rooms) {
        this.store.put('rooms', entry.room);
        this.store.put('members', {
          id: entry.room.id + ':' + plan.ownerId,
          roomId: entry.room.id,
          userId: plan.ownerId,
          role: 'owner',
        });
        this.store.put('segments', {
          id: entry.room.id + ':' + entry.room.segment,
          roomId: entry.room.id,
          characterId: entry.room.characterId,
          revision: entry.room.revision,
        });
        for (const turn of entry.turns) this.store.put('turns', turn);
        this.store.put('settings', { id: entry.sequenceKey, value: entry.counter });
      }
      for (const settings of plan.settings) this.store.put('settings', settings);
      this.store.put('imports', {
        id: plan.id,
        sourceHash: plan.sourceHash,
        mappingHash: plan.mappingHash,
        appliedAt: this.now(),
      } satisfies ImportRecord);
      return { applied: plan.convertible, alreadyApplied: false, skipped: plan.skipped };
    });
  }
}
