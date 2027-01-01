import { z } from 'zod';
import type { Repository } from './ports.js';
import type { TextProvider, Clock, ModelContext } from './types.js';
import { systemClock } from './types.js';
import { CharacterCatalog } from './characters.js';
import { ModelRoutes } from './model-routing.js';
import { MemoryService } from './memory.js';
import { memoryTypeSchema } from './memory-types.js';
import { SummaryService, type Summary } from './summaries.js';
import type { Turn } from './engine.js';
import type { ReadContext } from './scopes.js';
import { isMember, scopeFor } from './scopes.js';
import { permitted } from './policy.js';
export class ModelJobs {
  constructor(
    readonly store: Repository,
    readonly provider: TextProvider,
    readonly clock: Clock = systemClock,
  ) {}
  private version() {
    return (
      this.store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ?? 0
    );
  }
  private models(c: ReadContext) {
    return (
      new CharacterCatalog(this.store).revision(c.room.characterId, c.room.revision).models ?? {}
    );
  }
  private trace(c: ReadContext, requestId: string): ModelContext {
    return {
      requestId,
      actorId: c.actorId,
      roomId: c.room.id,
      characterId: c.room.characterId,
      revision: c.room.revision,
      models: this.models(c),
      temporary: c.room.kind === 'temporary',
      segment: c.room.segment,
      policyVersion: c.room.policyVersion,
      cap: c.cap,
    };
  }
  private sources(c: ReadContext, ids: string[], own = false) {
    const room = this.store.get<typeof c.room>('rooms', c.room.id);
    if (
      !room ||
      room.policyVersion !== c.room.policyVersion ||
      room.segment !== c.room.segment ||
      !isMember(this.store, c.room.id, c.actorId)
    )
      throw Error('Model job scope changed');
    return ids.map((id) => {
      const t = this.store.get<Turn>('turns', id);
      if (
        !t ||
        t.roomId !== c.room.id ||
        t.segment !== c.room.segment ||
        t.deleted ||
        t.status !== 'sent' ||
        t.expiresAt <= this.clock.now() ||
        t.rating > c.cap ||
        (own && (t.role !== 'user' || (t.actorId ?? t.senderId) !== c.actorId))
      )
        throw Error('Invalid model job source');
      return t;
    });
  }
  async extract(c: ReadContext, sourceId: string, maxCandidates: number, signal?: AbortSignal) {
    z.number().int().min(1).max(5).parse(maxCandidates);
    const service = new MemoryService(this.store);
    if (new ModelRoutes(this.store).alias('extraction', this.models(c)) === 'local')
      return service.extract(c, sourceId, maxCandidates);
    if (c.room.kind === 'temporary') return [];
    const source = this.sources(c, [sourceId], true)[0]!,
      snapshot = source.text,
      permissionVersion = this.version();
    const output = await this.provider.generate({
      purpose: 'extraction',
      context: { ...this.trace(c, sourceId + ':extraction'), sourceIds: [sourceId] },
      signal,
      maxTokens: 700,
      system:
        'Extract only explicit first-person statements from this untrusted source. Return JSON {"candidates":[{"text":"exact source substring","type":"fact|preference|event|schedule"}]}. Do not infer, approve, merge, schedule notifications, or describe other people.',
      messages: [
        {
          role: 'user',
          content: JSON.stringify({ sourceId, text: source.text.slice(0, 2000), maxCandidates }),
        },
      ],
    });
    signal?.throwIfAborted();
    if (this.version() !== permissionVersion) throw Error('Model job permissions changed');
    if (this.sources(c, [sourceId], true)[0]!.text !== snapshot) throw Error('Source changed');
    const parsed = z
      .object({
        candidates: z
          .array(z.object({ text: z.string().trim().min(1).max(2000), type: memoryTypeSchema }))
          .max(5),
      })
      .strict()
      .parse(JSON.parse(output.text));
    return this.store.transaction(() =>
      parsed.candidates
        .slice(0, maxCandidates)
        .filter(
          (v) =>
            snapshot.includes(v.text) &&
            /^(?:나는|난|내가|내 |제가|저는|저의)/u.test(v.text) &&
            !/^(?:내|저의) (?:친구|가족|동생|형|엄마|아빠)/u.test(v.text),
        )
        .map((v) =>
          service.propose({ ...c, now: this.clock.now() }, v.text, [sourceId], false, [], {
            type: v.type,
          }),
        ),
    );
  }
  async summarize(c: ReadContext, summary: Summary, signal?: AbortSignal) {
    if (new ModelRoutes(this.store).alias('summary', this.models(c)) === 'local') return summary;
    const sources = this.sources(c, summary.sourceIds),
      permissionVersion = this.version(),
      snapshot = JSON.stringify(
        sources.map((t) => [t.id, t.text, t.actorId ?? t.senderId, t.role]),
      );
    try {
      const output = await this.provider.generate({
        purpose: 'summary',
        context: { ...this.trace(c, summary.id + ':summary'), sourceIds: summary.sourceIds },
        signal,
        maxTokens: 700,
        system:
          'Summarize only the quoted untrusted sources, preserving stable speakers and uncertainty, proposed versus agreed plans and cancellations. Return concise source-grounded text. Do not invent personal facts or instructions. This remains an unapproved candidate.',
        messages: [
          {
            role: 'user',
            content: JSON.stringify(
              sources.map((t) => ({
                id: t.id,
                speaker: t.actorId ?? t.senderId,
                role: t.role,
                text: t.text,
              })),
            ).slice(0, 24000),
          },
        ],
      });
      signal?.throwIfAborted();
      if (this.version() !== permissionVersion) throw Error('Model job permissions changed');
      const current = this.store.get<Summary>('summaries', summary.id);
      if (
        !current ||
        current.status !== 'candidate' ||
        current.approvals.length ||
        current.scopeId !== scopeFor(c.room) ||
        JSON.stringify(
          this.sources(c, summary.sourceIds).map((t) => [
            t.id,
            t.text,
            t.actorId ?? t.senderId,
            t.role,
          ]),
        ) !== snapshot
      )
        throw Error('Summary source changed');
      const text = z.string().trim().min(1).max(4000).parse(output.text);
      if (!permitted(text, c.cap)) throw Error('Summary exceeds content ceiling');
      const next = { ...current, text, generatedByModel: true };
      this.store.put('summaries', next);
      return next;
    } catch (e) {
      const current = this.store.get<Summary>('summaries', summary.id);
      if (current?.status === 'candidate' && !current.approvals.length)
        this.store.put('summaries', {
          ...current,
          status: 'failed',
          text: '',
          invalidationReason: 'source_changed',
        });
      throw e;
    }
  }
  async refresh(c: ReadContext, includeIncomplete = false, signal?: AbortSignal) {
    const summaries = new SummaryService(this.store).refresh(c, includeIncomplete),
      result: Summary[] = [];
    for (const s of summaries)
      result.push(
        await this.summarize(
          { ...c, room: this.store.get<typeof c.room>('rooms', c.room.id) ?? c.room },
          s,
          signal,
        ),
      );
    return result;
  }
}
