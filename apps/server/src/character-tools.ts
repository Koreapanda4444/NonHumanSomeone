import type { Express } from 'express';
import { z } from 'zod';
import { ApiError, owner, tracked, type AppDependencies } from './app.js';
import { param } from './rooms.js';
import { CharacterCatalog, characterSchema } from '../../../packages/core/src/characters.js';
import {
  exportCharacter,
  reviewCharacter,
  importCharacter,
  characterChanges,
  characterDefinition,
} from '../../../packages/core/src/character-transfer.js';
import { ModelRoutes } from '../../../packages/core/src/model-routing.js';
import { instructions } from '../../../packages/core/src/style.js';
import { ceiling, permitted } from '../../../packages/core/src/policy.js';
export function registerCharacterTools(app: Express, deps: AppDependencies) {
  const { store, engine } = deps,
    chars = new CharacterCatalog(store),
    now = deps.now ?? Date.now;
  app.get('/api/v1/characters/:id/export', owner, (req, res) =>
    res.json(
      exportCharacter(
        store,
        param(req, 'id'),
        req.query.revision === undefined
          ? undefined
          : z.coerce.number().int().positive().parse(req.query.revision),
      ),
    ),
  );
  app.post('/api/v1/characters/import/review', owner, (req, res) =>
    res.json(reviewCharacter(store, req.body)),
  );
  app.post('/api/v1/characters/import', owner, (req, res) => {
    const input = z
      .object({ document: z.unknown(), expectedRevision: z.number().int().nonnegative() })
      .strict()
      .parse(req.body);
    res.json(importCharacter(store, input.document, input.expectedRevision));
  });
  app.post(
    '/api/v1/characters/:id/preview',
    tracked(deps, async (req, res) => {
      const { text, character, comparisonRevision, clientRequestId } = z
        .object({
          text: z.string().min(1).max(2000),
          character: characterSchema.optional(),
          comparisonRevision: z.number().int().positive().optional(),
          clientRequestId: z
            .string()
            .min(8)
            .max(100)
            .default(() => crypto.randomUUID()),
        })
        .strict()
        .parse(req.body);
      const definition = character ?? chars.get(param(req, 'id')),
        selected = comparisonRevision
          ? chars.revision(param(req, 'id'), comparisonRevision)
          : undefined,
        abort = new AbortController(),
        signal = deps.signal ? AbortSignal.any([abort.signal, deps.signal]) : abort.signal;
      res.on('close', () => {
        if (!res.writableEnded) abort.abort();
      });
      let jobsStarted = 0;
      const permissionChecks: (() => boolean)[] = [];
      const generate = async (c: typeof definition, part: string) => {
        const currentCap = () =>
            ceiling(
              c.rating,
              store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
              store.get<{ id: string; value: number }>('settings', 'user-rating:' + req.user!.id)
                ?.value ?? 0,
            ),
          cap = currentCap();
        const allowed = () =>
          !signal.aborted &&
          Boolean(store.get('users', req.user!.id)) &&
          (store.get<{ id: string; expiresAt: number }>('sessions', req.sessionId!)?.expiresAt ??
            0) > now() &&
          currentCap() === cap;
        permissionChecks.push(allowed);
        if (!allowed()) throw new ApiError(403, 'Preview permission changed');
        if (!permitted(text, cap)) throw new ApiError(400, 'Preview exceeds content ceiling');
        if (c.models) new ModelRoutes(store).validate(c.models);
        jobsStarted++;
        const output = await engine.provider.generate({
          purpose: 'text',
          context: {
            requestId: `preview:${clientRequestId}:${part}`,
            actorId: req.user!.id,
            characterId: c.id,
            models: c.models,
          },
          allowed,
          system: instructions(c, {}, cap, { text, referenceChars: text.length }),
          messages: [{ role: 'user', content: text }],
          maxTokens: 700,
          signal,
        });
        signal.throwIfAborted();
        if (!allowed()) throw new ApiError(403, 'Preview permission changed');
        if (!permitted(output.text, cap))
          throw new ApiError(400, 'Preview outside content ceiling');
        return output.text;
      };
      const output = await generate(definition, 'draft');
      let comparison:
        | {
            revision: number;
            text?: string;
            error?: string;
            changes: ReturnType<typeof characterChanges>;
          }
        | undefined;
      if (selected) {
        comparison = {
          revision: selected.revision,
          changes: characterChanges(characterDefinition(selected), characterDefinition(definition)),
        };
        try {
          comparison.text = await generate(selected, 'comparison');
        } catch {
          signal.throwIfAborted();
          comparison.error =
            '비교 버전 생성에 실패했어요. 이미 시작한 호출의 사용량은 운영 화면에서 확인해 주세요.';
        }
      }
      signal.throwIfAborted();
      if (permissionChecks.some((check) => !check()))
        throw new ApiError(403, 'Preview permission changed');
      res.json({
        text: output,
        saved: false,
        snapshot: { question: text, jobsStarted, roomStateChanged: false },
        ...(comparison ? { comparison } : {}),
      });
    }),
  );
}
