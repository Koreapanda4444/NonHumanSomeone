import { sniff } from '../../../packages/storage/src/media.js';
import { randomUUID, createHash } from 'node:crypto';
import { z } from 'zod';
import type { AppDependencies } from './app.js';
import {
  ModelCatalog,
  type ModelEntry,
  modelTaskSchema,
} from '../../../packages/core/src/models.js';
import { TaskRouter } from '../../../packages/providers/src/task-router.js';
import type { TextProvider, ModelInput, ModelOutput } from '../../../packages/core/src/types.js';
import { ModelRequests } from '../../../packages/core/src/model-requests.js';
import { GovernedProvider } from '../../../packages/providers/src/governance.js';
import { MockProvider } from '../../../packages/providers/src/mock.js';
import { ProviderError } from '../../../packages/providers/src/http.js';
import { UsageLedger, type UsageRecord } from '../../../packages/core/src/usage.js';
import { embeddingConfig } from '../../../packages/core/src/embeddings.js';
import { OllamaEmbeddings } from '../../../packages/providers/src/ollama-embeddings.js';
import { isMember } from '../../../packages/core/src/scopes.js';
import type { Room } from '../../../packages/core/src/ports.js';
export const diagnosticInputSchema = z
  .object({
    mode: z.enum(['mock', 'live']).default('mock'),
    allowActualCall: z.boolean().default(false),
    task: modelTaskSchema.optional(),
    requestId: z.string().uuid().optional(),
    roomId: z.string().optional(),
    mediaId: z.string().uuid().optional(),
  })
  .strict();
interface Result {
  id: string;
  ownerId: string;
  modelId: string;
  provider: string;
  task: string;
  mode: 'mock' | 'live';
  success: boolean;
  actualCallAttempted: boolean;
  simulated: boolean;
  externalAuthenticationVerified: boolean;
  latencyMs: number;
  at: number;
  category: string | null;
  checks: Record<string, number | boolean>;
  signature: string;
  sessionId: string;
}
export class ModelDiagnostics {
  readonly sessionId = randomUUID();
  readonly requests: ModelRequests;
  constructor(readonly deps: AppDependencies) {
    this.requests = new ModelRequests(deps.store, deps.now ?? Date.now);
  }
  text(entry: ModelEntry): TextProvider {
    const p = this.deps.engine.provider;
    if (p instanceof TaskRouter) return p.providerFor(entry);
    if (entry.id === 'runtime-text' && p.name === entry.provider) return p;
    throw new ProviderError('configuration_unavailable');
  }
  private signature(entry: ModelEntry) {
    const values = [
      'ollama-connection',
      'compatible-connection',
      'local-embeddings',
      'image-selected',
    ].map((id) => this.deps.store.get('settings', id));
    return createHash('sha256')
      .update(JSON.stringify([entry, values]))
      .digest('hex');
  }
  inspect(entry: ModelEntry) {
    try {
      if (!entry.enabled) throw new ProviderError('feature_disabled');
      if (entry.family === 'text') {
        const raw = this.text(entry);
        return {
          configured: true,
          category: null,
          vision: raw.supportsVision === true,
          stream: raw.supportsStreaming === true,
        };
      }
      if (entry.family === 'image') {
        const p = this.deps.images?.provider;
        if (!p || p.name !== entry.provider || p.model !== entry.modelId)
          throw new ProviderError('configuration_unavailable');
        return { configured: true, category: null, vision: false, stream: false };
      }
      if (entry.family === 'embedding') {
        if (!embeddingConfig(this.deps.store).enabled) throw new ProviderError('feature_disabled');
        return {
          configured: entry.provider === 'ollama',
          category: null,
          vision: false,
          stream: false,
        };
      }
      const speech = this.deps.speech,
        status = speech?.status(),
        configured = entry.tasks.every((task) =>
          task === 'stt'
            ? !!status?.input && speech?.stt?.modelId === entry.modelId
            : task === 'tts'
              ? !!status?.output && speech?.tts?.modelId === entry.modelId
              : false,
        );
      return {
        configured,
        category: configured ? null : 'configuration_unavailable',
        vision: false,
        stream: false,
      };
    } catch (e) {
      return {
        configured: false,
        category: e instanceof ProviderError ? e.code : 'configuration_unavailable',
        vision: false,
        stream: false,
      };
    }
  }
  snapshot() {
    const models = new ModelCatalog(this.deps.store);
    if (this.deps.engine.provider instanceof TaskRouter)
      models.syncText(this.deps.engine.provider.primary);
    else models.syncText(this.deps.engine.provider);
    return models.list().map((entry) => {
      const signature = this.signature(entry),
        results = this.deps.store
          .list<{ id: string; value: Result }>('settings')
          .filter((r) => r.id.startsWith('model-diagnostic:') && r.value.modelId === entry.id)
          .map((r) => ({
            ...r.value,
            current: r.value.sessionId === this.sessionId && r.value.signature === signature,
          }))
          .slice(-5);
      return { entry, ...this.inspect(entry), networkChecked: false, results };
    });
  }
  async test(actorId: string, alias: string, body: unknown) {
    const input = diagnosticInputSchema.parse(body),
      entry = new ModelCatalog(this.deps.store).get(alias),
      task = input.task ?? entry.tasks[0]!,
      nonce = input.requestId ?? randomUUID(),
      id = 'model-diagnostic:' + nonce,
      previous = this.deps.store.get<{ id: string; value: Result; requestSignature: string }>(
        'settings',
        id,
      ),
      requestSignature = createHash('sha256')
        .update(JSON.stringify([actorId, alias, task, input.mode, input.roomId, input.mediaId]))
        .digest('hex');
    if (previous) {
      if (previous.value.ownerId !== actorId || previous.requestSignature !== requestSignature)
        throw Error('Diagnostic request ID already used');
      return previous.value;
    }
    if (!entry.tasks.includes(task)) throw new ProviderError('unsupported_task');
    if (input.mode === 'live' && !input.allowActualCall)
      throw new ProviderError('explicit_live_confirmation_required');
    const at = this.deps.now?.() ?? Date.now(),
      start = performance.now(),
      requestId = 'diagnostic:' + input.mode + ':' + task + ':' + nonce,
      probe: ModelInput = {
        purpose: ['text', 'classification', 'summary', 'extraction'].includes(task)
          ? (task as 'text' | 'classification' | 'summary' | 'extraction')
          : 'text',
        context: { actorId, requestId },
        attempts: { used: 0, limit: 1 },
        system:
          'One explicit connection test. Return one short complete acknowledgement. No personal data or conversation history is included. ' +
          JSON.stringify({ roomId: input.roomId, mediaId: input.mediaId }),
        messages: [{ role: 'user', content: '연결 확인에 짧고 완전한 문장으로 답해줘.' }],
        maxTokens: 80,
        signal: this.deps.signal,
      };
    let success = false,
      category: string | null = null,
      checks: Record<string, number | boolean> = {};
    try {
      const out = await this.requests.run(
        probe,
        alias + ':' + task + ':' + input.mode,
        async () => {
          if (input.mode === 'mock')
            return new GovernedProvider(new MockProvider(), this.deps.store, 100).generate(probe);
          const state = this.inspect(entry);
          if (!state.configured)
            throw new ProviderError(state.category ?? 'configuration_unavailable');
          if (entry.family === 'text')
            return new GovernedProvider(this.text(entry), this.deps.store, 100).generate(probe);
          if (entry.family === 'image') {
            const controller = this.deps.images!,
              { id: usageId, provider, ledger } = controller.reserveGeneration(probe.context ?? {});
            try {
              const image = await provider.generate(
                'One original fictional blue circle on a plain white background.',
                this.deps.signal,
                controller.defaults,
              );
              ledger.observe(usageId, { images: 1, source: 'measured' });
              sniff(Buffer.from(image.bytes), image.mime);
              ledger.finish(usageId, 'success');
              return {
                text: '',
                tokens: 0,
                diagnosticChecks: {
                  generatedImages: 1,
                  generatedBytes: image.bytes.byteLength,
                  visuallyReviewed: false,
                },
              };
            } catch (e) {
              ledger.finish(
                usageId,
                this.deps.signal?.aborted ? 'cancelled' : 'failed',
                'diagnostic_failed',
              );
              throw e;
            }
          }
          if (entry.family === 'embedding') {
            const config = embeddingConfig(this.deps.store),
              vectors = await new OllamaEmbeddings(
                { ...config, model: entry.modelId },
                this.deps.providerTransport,
                this.deps.store,
              ).embed(['explicit connection test'], this.deps.signal, probe.context);
            return {
              text: '',
              tokens: 0,
              diagnosticChecks: { embeddingDimensions: vectors[0]?.length ?? 0 },
            };
          }
          if (!input.roomId) throw new ProviderError('room_required');
          const room = this.deps.store.get<Room>('rooms', input.roomId);
          if (!room || !isMember(this.deps.store, room.id, actorId))
            throw new ProviderError('room_unavailable');
          if (task === 'stt') {
            if (!input.mediaId || !this.deps.media)
              throw new ProviderError('audio_sample_required');
            const file = await this.deps.media.read(actorId, input.mediaId);
            if (file.media.roomId !== room.id || !file.media.mime.startsWith('audio/'))
              throw new ProviderError('audio_sample_required');
            const recognized = await this.deps.speech!.transcribe(
              actorId,
              room,
              file.bytes,
              file.media.mime,
              this.deps.signal,
              probe.context,
            );
            return {
              text: '',
              tokens: 0,
              diagnosticChecks: {
                recognizedCharacters: recognized.text.length,
                transcriptRetained: false,
              },
            };
          }
          const audio = await this.deps.speech!.synthesize(
            actorId,
            room,
            '연결 확인 음성이에요.',
            this.deps.signal,
            probe.context,
          );
          return {
            text: '',
            tokens: 0,
            diagnosticChecks: { generatedAudioBytes: audio.byteLength, audioRetained: false },
          };
        },
      );
      const extra = (out as ModelOutput & { diagnosticChecks?: Record<string, number | boolean> })
        .diagnosticChecks;
      checks = extra ?? {
        returnedCharacters: out.text.length,
        realStreamConsumed: out.streamed === true,
      };
      success = true;
    } catch (e) {
      category = this.deps.signal?.aborted
        ? 'cancelled'
        : e instanceof ProviderError
          ? e.code
          : e instanceof Error &&
              /^(?:quota_(?:exceeded|cost_unknown|usage_unknown)|daily_limit|context_limit|scope_changed)$/.test(
                e.message,
              )
            ? e.message
            : 'diagnostic_failed';
    }
    const usage = this.deps.store
        .list<UsageRecord>('usage')
        .filter((u) => u.requestId === requestId),
      actualCallAttempted =
        !this.deps.diagnosticSimulation &&
        input.mode === 'live' &&
        usage.some((u) => (u.providerId ?? u.provider) !== 'mock');
    const result: Result = {
      id: nonce,
      ownerId: actorId,
      modelId: alias,
      provider: entry.provider,
      task,
      mode: input.mode,
      success,
      actualCallAttempted,
      simulated: this.deps.diagnosticSimulation === true,
      externalAuthenticationVerified:
        success &&
        actualCallAttempted &&
        ['openai', 'gemini', 'openrouter'].includes(entry.provider),
      latencyMs: performance.now() - start,
      at,
      category,
      checks,
      signature: this.signature(entry),
      sessionId: this.sessionId,
    };
    this.deps.store.put('settings', { id, value: result, requestSignature });
    return result;
  }
}
