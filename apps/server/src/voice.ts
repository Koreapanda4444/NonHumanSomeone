import { tracked } from './app.js';
import express, { type Express, type Response } from 'express';
import type { AppDependencies } from './app.js';
import { ApiError } from './app.js';
import { roomAccess, param } from './rooms.js';
import { context } from './features.js';
import { permitted } from '../../../packages/core/src/policy.js';
import type { Turn } from '../../../packages/core/src/engine.js';
function cancellation(res: Response) {
  const c = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) c.abort();
  });
  return c;
}
export function registerVoice(app: Express, deps: AppDependencies) {
  app.get('/api/v1/voice/status', (_req, res) =>
    res.json(
      deps.speech?.status() ?? {
        input: false,
        output: false,
        maxSeconds: 60,
        rawAudioRetained: false,
        generatedVoice: true,
      },
    ),
  );
  app.post(
    '/api/v1/rooms/:id/transcribe',
    express.raw({ type: () => true, limit: '5mb' }),
    tracked(deps, async (req, res) => {
      const room = roomAccess(deps, req);
      if (!deps.speech) throw new ApiError(503, 'Speech unavailable');
      const version = room.policyVersion,
        abort = cancellation(res);
      if (!Buffer.isBuffer(req.body)) throw new ApiError(400, 'Binary audio required');
      const result = await deps.speech.transcribe(
        req.user!.id,
        room,
        req.body,
        req.get('Content-Type') ?? '',
        deps.signal ? AbortSignal.any([abort.signal, deps.signal]) : abort.signal,
      );
      const ctx = context(deps, req, room.id);
      if (ctx.room.policyVersion !== version || !permitted(result.text, ctx.cap))
        throw new ApiError(400, 'Transcript outside the current scope');
      res.json(result);
    }),
  );
  app.post(
    '/api/v1/turns/:id/speech',
    tracked(deps, async (req, res) => {
      const turn = deps.engine.findTurn(param(req, 'id'));
      if (!turn || turn.status !== 'sent' || turn.deleted)
        throw new ApiError(404, 'Checked reply not found');
      const room = roomAccess(deps, req, turn.roomId),
        ctx = context(deps, req, room.id);
      if (turn.rating > ctx.cap || !deps.speech)
        throw new ApiError(400, 'Voice unavailable for this reply');
      const abort = cancellation(res),
        bytes = await deps.speech
          .synthesize(
            req.user!.id,
            room,
            turn.text,
            deps.signal ? AbortSignal.any([abort.signal, deps.signal]) : abort.signal,
          )
          .catch((error) => {
            if (error instanceof Error && error.message === 'unsupported_character_voice')
              throw new ApiError(409, '선택한 캐릭터 음성이 지원되지 않아 텍스트로 표시해요.');
            throw error;
          });
      roomAccess(deps, req, room.id);
      if (deps.store.get<typeof room>('rooms', room.id)?.policyVersion !== room.policyVersion)
        throw new ApiError(400, 'Scope changed');
      res
        .set({
          'Content-Type': 'audio/wav',
          'Cache-Control': 'no-store',
          'X-NHS-Generated-Voice': '1',
        })
        .send(Buffer.from(bytes));
    }),
  );
}
