import { tokenUsage } from '../../core/src/usage.js';
import { z } from 'zod';
import type { TextProvider, ModelInput } from '../../core/src/types.js';
import { post, type Fetch } from './http.js';
const schema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().optional(),
      }),
    )
    .default([]),
  usage: z
    .object({
      total_tokens: z.number().optional(),
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
    })
    .optional(),
});
export class OpenRouterProvider implements TextProvider {
  readonly name = 'openrouter';
  constructor(
    private key: string,
    private model: string,
    private transport: Fetch = fetch,
    readonly supportsVision = false,
  ) {
    if (!key || !model) throw Error('OpenRouter credentials and model required');
  }
  get modelId() {
    return this.model;
  }
  async generate(input: ModelInput) {
    if (input.media?.length && !this.supportsVision)
      throw Error('Selected model does not support vision');
    const r = schema.parse(
      await post(
        'https://openrouter.ai/api/v1/chat/completions',
        this.key,
        {
          model: this.model,
          messages: [
            { role: 'system', content: input.system },
            ...input.messages.map((m, i) => ({
              role: m.role,
              content:
                i === input.messages.length - 1 && input.media?.length
                  ? [
                      {
                        type: 'text',
                        text: m.senderId ? `[speaker ${m.senderId}] ${m.content}` : m.content,
                      },
                      ...input.media.map((media) => ({
                        type: 'image_url',
                        image_url: { url: `data:${media.mime};base64,${media.data}` },
                      })),
                    ]
                  : m.senderId
                    ? `[speaker ${m.senderId}] ${m.content}`
                    : m.content,
            })),
          ],
          max_tokens: input.maxTokens,
          provider: { allow_fallbacks: false },
        },
        this.transport,
        input.signal,
      ),
    );
    return {
      text: r.choices[0]?.message.content?.trim() ?? '',
      tokens: r.usage?.total_tokens ?? 0,
      usage: tokenUsage(r.usage?.prompt_tokens, r.usage?.completion_tokens, r.usage?.total_tokens),
      incomplete: r.choices[0]?.finish_reason === 'length',
    };
  }
}
