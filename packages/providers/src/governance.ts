import { incompleteKorean } from '../../core/src/sentence-quality.js';
import { randomUUID } from 'node:crypto';
import type { Repository } from '../../core/src/ports.js';
import type { TextProvider, ModelInput, ModelOutput, Clock } from '../../core/src/types.js';
import { systemClock } from '../../core/src/types.js';
import { ProviderError } from './http.js';
export interface Usage {
  id: string;
  provider: string;
  at: number;
  tokens: number;
  status: 'reserved' | 'success' | 'failed';
  category?: string;
}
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
      const at = this.clock.now();
      const start = new Date(at).setUTCHours(0, 0, 0, 0);
      const usage: Usage = {
        id: randomUUID(),
        provider: this.name,
        at,
        tokens: 0,
        status: 'reserved',
      };
      this.store.transaction(() => {
        if (
          this.store.list<Usage>('usage').filter((x) => x.at >= start && x.provider === this.name)
            .length >=
          (this.store.get<{ id: string; dailyCalls: number }>('settings', 'usage-limits')
            ?.dailyCalls ?? this.dailyCalls)
        )
          throw new ProviderError('daily_limit');
        this.store.put('usage', usage);
      });
      try {
        const result = await this.provider.generate(request);
        this.store.put('usage', { ...usage, tokens: result.tokens, status: 'success' });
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
        this.store.put('usage', { ...usage, status: 'failed', category: code });
        if (input.purpose === 'classification') throw e;
        if (!['transient', 'rate_limit'].includes(code) || attempt === 2) throw e;
        await this.wait(Math.min(2000, 200 * 2 ** attempt));
      }
    }
    throw new ProviderError('call_limit');
  }
}
