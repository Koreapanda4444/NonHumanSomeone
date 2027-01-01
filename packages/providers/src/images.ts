import type { ImageOptions, ImageCapabilities } from '../../core/src/image-request.js';
import { z } from 'zod';
import type { ImageProvider } from '../../core/src/images.js';
import { post, type Fetch } from './http.js';
const base64 = z
  .string()
  .max(15 * 1024 * 1024)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/);
export class OpenAIImages implements ImageProvider {
  readonly name = 'openai';
  readonly capabilities: ImageCapabilities = {
    formats: ['auto', 'png'],
    sizes: ['auto', '1024x1024'],
  };
  constructor(
    private key: string,
    readonly model: string,
    private transport: Fetch = fetch,
  ) {
    if (!key || !model) throw Error('OpenAI image settings required');
  }
  async generate(prompt: string, signal?: AbortSignal, options?: ImageOptions) {
    if (
      options &&
      (!this.capabilities.formats.includes(options.format) ||
        !this.capabilities.sizes.includes(options.size))
    )
      throw Error('Unsupported image options');
    const r = z.object({ data: z.array(z.object({ b64_json: base64 })).min(1) }).parse(
      await post(
        'https://api.openai.com/v1/images/generations',
        this.key,
        {
          model: this.model,
          prompt,
          n: 1,
          size: options?.size && options.size !== 'auto' ? options.size : '1024x1024',
          output_format: options?.format && options.format !== 'auto' ? options.format : 'png',
        },
        this.transport,
        signal,
      ),
    );
    return { bytes: Buffer.from(r.data[0]!.b64_json, 'base64'), mime: 'image/png' };
  }
}
export class GeminiImages implements ImageProvider {
  readonly name = 'gemini';
  readonly capabilities: ImageCapabilities = { formats: ['auto'], sizes: ['auto'] };
  constructor(
    private key: string,
    readonly model: string,
    private transport: Fetch = fetch,
  ) {
    if (!key || !/^[-\w.]+$/.test(model)) throw Error('Gemini image settings required');
  }
  async generate(prompt: string, signal?: AbortSignal, options?: ImageOptions) {
    if (
      options &&
      (!this.capabilities.formats.includes(options.format) ||
        !this.capabilities.sizes.includes(options.size))
    )
      throw Error('Unsupported image options');
    const r = z
      .object({
        candidates: z
          .array(
            z.object({
              content: z.object({
                parts: z.array(
                  z.object({
                    thought: z.boolean().optional(),
                    inlineData: z
                      .object({
                        mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
                        data: base64,
                      })
                      .optional(),
                  }),
                ),
              }),
            }),
          )
          .min(1),
      })
      .parse(
        await post(
          `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`,
          '',
          {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
          },
          this.transport,
          signal,
          { 'x-goog-api-key': this.key },
        ),
      );
    const image = r.candidates
      .flatMap((c) => c.content.parts)
      .find((p) => p.inlineData && !p.thought)?.inlineData;
    if (!image) throw Error('Image data missing');
    return { bytes: Buffer.from(image.data, 'base64'), mime: image.mimeType };
  }
}
