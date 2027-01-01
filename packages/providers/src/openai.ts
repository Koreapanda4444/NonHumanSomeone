import { tokenUsage } from '../../core/src/usage.js';
import { z } from 'zod';
import type { TextProvider, ModelInput } from '../../core/src/types.js';
import { post, type Fetch } from './http.js';
const schema = z.object({
  output: z
    .array(
      z.object({
        type: z.string(),
        content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
      }),
    )
    .default([]),
  usage: z
    .object({
      total_tokens: z.number().optional(),
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .optional(),
  status: z.string().optional(),
});
export class OpenAIProvider implements TextProvider {
  readonly name = 'openai';
  constructor(
    private key: string,
    private model: string,
    private transport: Fetch = fetch,
    readonly supportsVision = false,
  ) {
    if (!key || !model) throw Error('OpenAI credentials and model required');
  }
  get modelId() {
    return this.model;
  }
  async generate(input: ModelInput) {
    if (input.media?.length && !this.supportsVision)
      throw Error('Selected model does not support vision');
    const response = schema.parse(
      await post(
        'https://api.openai.com/v1/responses',
        this.key,
        {
          model: this.model,
          store: false,
          instructions: input.system,
          input: input.messages.map((m, i) => ({
            role: m.role,
            content:
              i === input.messages.length - 1 && input.media?.length
                ? [
                    {
                      type: 'input_text',
                      text: m.senderId ? `[speaker ${m.senderId}] ${m.content}` : m.content,
                    },
                    ...input.media.map((media) => ({
                      type: 'input_image',
                      image_url: `data:${media.mime};base64,${media.data}`,
                    })),
                  ]
                : m.senderId
                  ? `[speaker ${m.senderId}] ${m.content}`
                  : m.content,
          })),
          max_output_tokens: input.maxTokens,
        },
        this.transport,
        input.signal,
      ),
    );
    return {
      text: response.output
        .filter((x) => x.type === 'message')
        .flatMap((x) => x.content ?? [])
        .filter((x) => x.type === 'output_text')
        .map((x) => x.text ?? '')
        .join('\n')
        .trim(),
      tokens: response.usage?.total_tokens ?? 0,
      usage: tokenUsage(
        response.usage?.input_tokens,
        response.usage?.output_tokens,
        response.usage?.total_tokens,
      ),
      incomplete: response.status === 'incomplete',
    };
  }
}
