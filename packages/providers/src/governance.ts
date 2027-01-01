import { consumeStream } from './checked-stream.js';
import { temporaryProviderFailure } from '../../core/src/fallbacks.js';
import { UsageLedger, usageObservationSchema, type UsageRecord } from '../../core/src/usage.js';
import { incompleteKorean } from '../../core/src/sentence-quality.js';
import type { Repository } from '../../core/src/ports.js';
import type { TextProvider, ModelInput, ModelOutput, Clock } from '../../core/src/types.js';
import { systemClock } from '../../core/src/types.js';
import { ProviderError } from './http.js';
export type Usage = UsageRecord;
export const incomplete = incompleteKorean;
export class GovernedProvider implements TextProvider {
  readonly name: string;
  get supportsStreaming() {
    return this.provider.supportsStreaming === true;
  }
  get supportsVision() {
    return this.provider.supportsVision === true;
  }
  get modelId() {
    return this.provider.modelId;
  }
  constructor(
    private provider: TextProvider,
    private store: Repository,
    private dailyCalls = 100,
    private clock: Clock = systemClock,
    private wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.name = provider.name;
  }
  async generate(input: ModelInput): Promise<ModelOutput> {
    let repair = false;
    let request = input;
    for (let attempt = 0; attempt < (input.purpose === 'classification' ? 1 : 3); attempt++) {
      input.signal?.throwIfAborted();
      if (input.attempts && input.attempts.used >= input.attempts.limit)
        throw new ProviderError('call_limit');
      const at = this.clock.now();
      const start = new Date(at).setUTCHours(0, 0, 0, 0);
      const ledger = new UsageLedger(this.store, () => this.clock.now());
      let usage!: UsageRecord;
      this.store.transaction(() => {
        if (
          this.store.list<Usage>('usage').filter((x) => x.at >= start && x.provider === this.name)
            .length >=
          (this.store.get<{ id: string; dailyCalls: number }>('settings', 'usage-limits')
            ?.dailyCalls ?? this.dailyCalls)
        )
          throw new ProviderError('daily_limit');
        usage = ledger.reserve({
          provider: this.name,
          model: this.modelId,
          task: input.purpose ?? 'text',
          context: input.context,
          attempt: input.attempts ? input.attempts.used + 1 : attempt + 1,
          reservation: input.budget ?? {
            inputTokens:
              Buffer.byteLength(
                input.system + input.messages.map((m) => m.content).join(''),
                'utf8',
              ) +
              2048 +
              (input.media?.reduce((n, m) => n + m.data.length, 0) ?? 0),
            outputTokens: input.maxTokens,
            totalTokens:
              Buffer.byteLength(
                input.system + input.messages.map((m) => m.content).join(''),
                'utf8',
              ) +
              2048 +
              (input.media?.reduce((n, m) => n + m.data.length, 0) ?? 0) +
              input.maxTokens,
          },
        });
      });
      try {
        if (input.attempts) input.attempts.used++;
        const result =
          request.streaming && this.provider.supportsStreaming && this.provider.stream
            ? await consumeStream(this.provider, request)
            : await this.provider.generate(request);
        ledger.observe(usage.id, result.usage ?? usageObservationSchema.parse({}), result.tokens);
        input.signal?.throwIfAborted();
        ledger.finish(usage.id, 'success');
        if (input.purpose && input.purpose !== 'text') return result;
        if (!result.text.trim() || result.incomplete || incomplete(result.text)) {
          if (repair || attempt === 2) throw new ProviderError('invalid_response');
          repair = true;
          request = {
            ...input,
            messages: [
              ...input.messages,
              {
                role: 'user',
                content:
                  'Write one complete nonempty reply to the last user message. Replace the incomplete answer; finish Korean particles and clause endings. Intentional complete short acknowledgements such as ㅇㅇ or ㅋㅋ are valid. Return only the final answer.',
              },
            ],
          };
          continue;
        }
        return result;
      } catch (e) {
        const code =
          e instanceof ProviderError ? e.code : e instanceof TypeError ? 'transient' : 'failed';
        ledger.finish(
          usage.id,
          input.signal?.aborted ? 'cancelled' : 'failed',
          input.signal?.aborted ? 'cancelled' : code,
        );
        input.signal?.throwIfAborted();
        if (
          input.attempts &&
          (input.deliveryStarted?.() ||
            !!(e && typeof e === 'object' && 'outputStarted' in e && e.outputStarted))
        )
          input.attempts.outputStarted = true;
        if (
          input.deliveryStarted?.() ||
          input.attempts?.outputStarted ||
          !!(e && typeof e === 'object' && 'outputStarted' in e && e.outputStarted)
        )
          throw e;
        if (input.purpose === 'classification') throw e;
        if (
          input.attempts?.stopOnTransient &&
          temporaryProviderFailure(e, input.attempts.outputStarted)
        )
          throw e;
        if (
          !['transient', 'rate_limit'].includes(code) ||
          attempt === 2 ||
          (input.attempts && input.attempts.used >= input.attempts.limit)
        )
          throw e;
        await this.wait(Math.min(2000, 200 * 2 ** attempt));
      }
    }
    throw new ProviderError('call_limit');
  }
}
