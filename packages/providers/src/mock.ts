import { tokenUsage } from '../../core/src/usage.js';
import type { TextProvider, ModelInput, ModelOutput } from '../../core/src/types.js';
export class MockProvider implements TextProvider {
  readonly name = 'mock';
  readonly modelId = 'mock';
  calls = 0;
  async generate(input: ModelInput): Promise<ModelOutput> {
    input.signal?.throwIfAborted();
    this.calls++;
    const style = JSON.parse(input.system.match(/^Style: (.*)$/m)?.[1] ?? '{}') as {
      address?: string;
      length?: string;
      speech?: string;
    };
    const suffix =
      style.length === 'rich'
        ? ' 추가 설명도 함께 확인할 수 있어. 입력과 응답은 모의 데이터야.'
        : '';
    const text = `[모의 · 희수] ${style.address ? style.address + ', ' : ''} ${input.messages.at(-1)?.content ?? ''} — ${style.speech === 'polite' ? '입력을 받았어요.' : '입력을 받았어.'}${suffix}`;
    return {
      text,
      usage: tokenUsage(undefined, undefined, undefined, 'mock'),
      tokens: Math.ceil(text.length / 3),
    };
  }
}
