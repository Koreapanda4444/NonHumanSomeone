import { characterModelsSchema, ModelRoutes } from './model-routing.js';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import type { Room, Repository } from './ports.js';
import { ConversationSessions } from './conversation-sessions.js';
export const appearanceSchema = z
  .object({
    features: z.string().max(1000).default(''),
    outfit: z.string().max(500).default(''),
    palette: z.string().max(300).default(''),
    style: z.string().max(500).default(''),
  })
  .strict();
const score = z.number().int().min(0).max(100);
export const characterSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
    name: z.string().min(1).max(80),
    background: z.string().max(4000),
    aliases: z.array(z.string().max(80)).max(20).default([]),
    fictionalBirthday: z
      .string()
      .refine(
        (value) =>
          value === '' ||
          (/^\d{2}-\d{2}$/.test(value) &&
            !Number.isNaN(Date.parse('2000-' + value + 'T00:00:00Z')) &&
            new Date('2000-' + value + 'T00:00:00Z').toISOString().slice(5, 10) === value),
        'Use a valid fictional MM-DD date',
      )
      .default(''),
    hobbies: z.array(z.string().max(80)).max(30).default([]),
    likes: z.array(z.string().max(80)).max(30).default([]),
    dislikes: z.array(z.string().max(80)).max(30).default([]),
    values: z.array(z.string().max(160)).max(20).default([]),
    interests: z.array(z.string().max(80)).max(30),
    conflicts: z.array(z.string().max(200)).max(30),
    traits: z
      .object({
        energy: score,
        playfulness: score,
        empathy: score,
        curiosity: score,
        initiative: score,
        expression: score,
        honesty: score.default(50),
        shyness: score.default(50),
        volatility: score.default(50),
        confidence: score.default(50),
        sociability: score.default(50),
        seriousness: score.default(50),
      })
      .strict(),
    style: z
      .object({
        speech: z.enum(['casual', 'polite', 'mixed']),
        length: z.enum(['short', 'normal', 'rich']),
        emoji: score,
        address: z.string().max(40),
        relation: z.enum(['up', 'same', 'down']),
      })
      .strict(),
    models: characterModelsSchema.optional(),
    presentation: z
      .object({
        avatarMediaId: z.string().uuid().nullable().default(null),
        defaultVoice: z.string().max(80).default(''),
        appearance: appearanceSchema.optional(),
      })
      .strict()
      .default({ avatarMediaId: null, defaultVoice: '' }),
    language: z
      .object({
        expressions: z.array(z.string().max(100)).max(20).default([]),
        avoid: z.array(z.string().max(100)).max(30).default([]),
        replyHabits: z
          .array(z.enum(['answer_first', 'acknowledge_first', 'avoid_questions']))
          .max(3)
          .default([]),
      })
      .strict()
      .default({ expressions: [], avoid: [], replyHabits: [] }),
    rating: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(17)]).default(0),
    examples: z
      .array(
        z
          .object({
            scenario: z.enum(['greeting', 'chat', 'question', 'serious']).default('chat'),
            user: z.string().max(1000),
            assistant: z.string().max(1000),
          })
          .strict(),
      )
      .max(20),
  })
  .strict();
export type Character = z.infer<typeof characterSchema>;
export interface CharacterRecord extends Character {
  revision: number;
  active: boolean;
}
export class CharacterCatalog {
  constructor(readonly store: Repository) {}
  create(value: unknown) {
    const c = characterSchema.parse(value);
    if (c.models) new ModelRoutes(this.store).validate(c.models);
    if (this.store.get('characters', c.id)) throw Error('Duplicate character ID');
    const record: CharacterRecord = { ...c, revision: 1, active: true };
    this.store.put('characters', record);
    this.store.put('character_revisions', { ...record, id: c.id + ':1', characterId: c.id });
    return record;
  }
  publish(id: string, value: unknown) {
    const c = characterSchema.parse(value);
    if (c.models) new ModelRoutes(this.store).validate(c.models);
    if (c.id !== id) throw Error('Character ID is immutable');
    const old = this.get(id);
    const record = { ...c, revision: old.revision + 1, active: old.active };
    this.store.transaction(() => {
      this.store.put('characters', record);
      this.store.put('character_revisions', {
        ...record,
        id: id + ':' + record.revision,
        characterId: id,
      });
    });
    return record;
  }
  revision(id: string, revision: number) {
    const c = this.store.get<CharacterRecord & { characterId: string }>(
      'character_revisions',
      id + ':' + revision,
    );
    if (!c) throw Error('Revision not found');
    const { revision: version, active, characterId: _, ...definition } = c;
    return { ...characterSchema.parse({ ...definition, id }), revision: version, active };
  }
  restore(id: string, revision: number) {
    const {
      revision: _,
      active: __,
      characterId: ___,
      ...c
    } = this.store.get<CharacterRecord & { characterId: string }>(
      'character_revisions',
      id + ':' + revision,
    ) ?? {};
    return this.publish(id, { ...c, id });
  }
  clone(id: string, newId: string, revision?: number) {
    const {
      revision: _,
      active: __,
      ...c
    } = revision === undefined ? this.get(id) : this.revision(id, revision);
    return this.create({ ...c, id: newId, name: c.name + ' 사본' });
  }
  bind(roomId: string, characterId: string, revision?: number) {
    const c = this.get(characterId);
    if (!c.active) throw Error('Character inactive');
    const target = this.revision(characterId, revision ?? c.revision);
    const room = this.store.get<Room>('rooms', roomId);
    if (!room) throw Error('Room not found');
    const segment = room.characterId === characterId ? room.segment : randomUUID();
    this.store.transaction(() => {
      new ConversationSessions(this.store).clearRoom(roomId);
      this.store.put('rooms', {
        ...room,
        characterId,
        revision: target.revision,
        segment,
        policyVersion: room.policyVersion + 1,
      });
      this.store.put('segments', {
        id: roomId + ':' + segment,
        roomId,
        characterId,
        revision: target.revision,
      });
    });
    return this.store.get<Room>('rooms', roomId)!;
  }
  deactivate(id: string, replacement?: string) {
    const rooms = this.store.list<Room>('rooms').filter((r) => r.characterId === id);
    if (rooms.length && !replacement)
      throw Error('Replacement required for rooms: ' + rooms.map((r) => r.id).join(','));
    if (replacement === id) throw Error('Different replacement required');
    this.store.transaction(() => {
      for (const r of rooms) this.bind(r.id, replacement!);
      this.store.put('characters', { ...this.get(id), active: false });
    });
    return rooms.map((r) => r.id);
  }
  get(id: string) {
    const c = this.store.get<CharacterRecord>('characters', id);
    if (!c) throw Error('Character not found');
    const { revision, active, ...definition } = c;
    return { ...characterSchema.parse(definition), revision, active };
  }
}
