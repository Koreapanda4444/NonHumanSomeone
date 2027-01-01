import { tokenUsage } from '../../core/src/usage.js';
import { z } from 'zod';
import type { TextProvider, ModelInput } from '../../core/src/types.js';
import { post, type Fetch } from './http.js';
const schema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z.object({ text: z.string().optional(), thought: z.boolean().optional() }),
            ),
          })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .default([]),
  usageMetadata: z
    .object({
      totalTokenCount: z.number().optional(),
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
    })
    .optional(),
});
export class GeminiProvider implements TextProvider {
  readonly name = 'gemini';
  constructor(
    private key: string,
    private model: string,
    private transport: Fetch = fetch,
    readonly supportsVision = false,
  ) {
    if (!key || !/^[-\w.]+$/.test(model)) throw Error('Gemini credentials and model required');
  }
  get modelId() {
    return this.model;
  }
  async generate(input: ModelInput) {
    if (input.media?.length && !this.supportsVision)
      throw Error('Selected model does not support vision');
    const response = schema.parse(
      await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`,
        '',
        {
          systemInstruction: { parts: [{ text: input.system }] },
          contents: input.messages.map((m, i) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [
              { text: m.senderId ? `[speaker ${m.senderId}] ${m.content}` : m.content },
              ...(i === input.messages.length - 1
                ? (input.media?.map((media) => ({
                    inlineData: { mimeType: media.mime, data: media.data },
                  })) ?? [])
                : []),
            ],
          })),
          generationConfig: { maxOutputTokens: input.maxTokens },
        },
        this.transport,
        input.signal,
        { 'x-goog-api-key': this.key },
      ),
    );
    const candidate = response.candidates[0];
    return {
      text: (candidate?.content?.parts ?? [])
        .filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('\n')
        .trim(),
      tokens: response.usageMetadata?.totalTokenCount ?? 0,
      usage: tokenUsage(
        response.usageMetadata?.promptTokenCount,
        response.usageMetadata?.candidatesTokenCount,
        response.usageMetadata?.totalTokenCount,
      ),
      incomplete: candidate?.finishReason === 'MAX_TOKENS',
    };
  }
}
