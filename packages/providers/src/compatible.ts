import { tokenUsage, type UsageObservation } from '../../core/src/usage.js';
import { z } from 'zod';
import {
  compatibleConnectionSchema,
  type CompatibleConnection,
} from '../../core/src/compatible-models.js';
import type { TextProvider, ModelInput, ModelOutput, ModelChunk } from '../../core/src/types.js';
import { ProviderError, post, checkProviderResponse, type Fetch } from './http.js';
import { sseEvents } from './sse.js';
const usage = z
  .object({
    total_tokens: z.number().int().nonnegative().optional(),
    prompt_tokens: z.number().int().nonnegative().optional(),
    completion_tokens: z.number().int().nonnegative().optional(),
  })
  .nullable()
  .optional();
export class StreamProviderError extends ProviderError {
  readonly outputStarted = true;
}
export class CompatibleProvider implements TextProvider {
  readonly name = 'openai-compatible';
  readonly supportsVision = false;
  get supportsStreaming() {
    return this.configuration().stream;
  }
  constructor(
    private initial: CompatibleConnection,
    private key: string | undefined,
    private transport: Fetch = fetch,
    private read?: () => CompatibleConnection | undefined,
  ) {
    compatibleConnectionSchema.parse(initial);
  }
  configuration() {
    return compatibleConnectionSchema.parse(this.read?.() ?? this.initial);
  }
  get modelId() {
    return this.configuration().model;
  }
  private url() {
    const base = new URL(this.configuration().endpoint);
    base.pathname = base.pathname.replace(/\/$/, '') + '/chat/completions';
    return base.href;
  }
  private body(input: ModelInput, stream: boolean) {
    if (input.media?.length) throw new ProviderError('unsupported_vision');
    return {
      model: this.modelId,
      store: false,
      messages: [
        { role: 'system', content: input.system },
        ...input.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
      max_tokens: input.maxTokens,
      stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    };
  }
  async generate(input: ModelInput): Promise<ModelOutput> {
    input.signal?.throwIfAborted();
    if (this.configuration().stream) {
      const iterator = this.stream(input);
      for (;;) {
        const value = await iterator.next();
        if (value.done) return value.value;
      }
    }
    const raw = await post(
      this.url(),
      this.key ?? '',
      this.body(input, false),
      this.transport,
      input.signal,
    );
    const r = z
        .object({
          choices: z
            .array(
              z.object({
                message: z.object({
                  content: z.string().max(200000).nullable(),
                  refusal: z.string().nullable().optional(),
                }),
                finish_reason: z.string().nullable().optional(),
              }),
            )
            .min(1),
          usage,
        })
        .parse(raw),
      choice = r.choices[0]!;
    if (choice.message.refusal || choice.finish_reason === 'content_filter')
      throw new ProviderError('refusal');
    return {
      text: choice.message.content ?? '',
      tokens:
        r.usage?.total_tokens ?? (r.usage?.prompt_tokens ?? 0) + (r.usage?.completion_tokens ?? 0),
      usage: tokenUsage(r.usage?.prompt_tokens, r.usage?.completion_tokens, r.usage?.total_tokens),
      incomplete: choice.finish_reason === 'length',
    };
  }
  async *stream(input: ModelInput): AsyncGenerator<ModelChunk, ModelOutput> {
    input.signal?.throwIfAborted();
    const body = this.body(input, true),
      response = await this.transport(this.url(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.key ? { Authorization: 'Bearer ' + this.key } : {}),
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: input.signal
          ? AbortSignal.any([input.signal, AbortSignal.timeout(30000)])
          : AbortSignal.timeout(30000),
      });
    await checkProviderResponse(response);
    if (!response.headers.get('content-type')?.includes('text/event-stream'))
      throw new ProviderError('invalid_stream');
    let text = '',
      sequence = 0,
      done = false,
      finish: string | undefined,
      total = 0;
    let observed: UsageObservation = tokenUsage(undefined, undefined, undefined);
    const seen = new Map<string, string>();
    try {
      for await (const event of sseEvents(response, input.signal)) {
        const data = event.data;
        if (event.id) {
          const previous = seen.get(event.id);
          if (previous !== undefined) {
            if (previous !== data) throw new ProviderError('conflicting_stream_chunk');
            continue;
          }
          if (seen.size >= 8192) throw new ProviderError('stream_limit');
          seen.set(event.id, data);
        }
        if (data === '[DONE]') {
          done = true;
          break;
        }
        const raw = JSON.parse(data);
        if (raw.error) throw new ProviderError('stream_failed');
        const r = z
          .object({
            choices: z.array(
              z.object({
                index: z.number().int().optional(),
                delta: z.object({
                  content: z.string().nullable().optional(),
                  refusal: z.string().nullable().optional(),
                }),
                finish_reason: z.string().nullable().optional(),
              }),
            ),
            usage,
          })
          .parse(raw);
        if (r.usage)
          observed = tokenUsage(
            r.usage.prompt_tokens,
            r.usage.completion_tokens,
            r.usage.total_tokens,
          );
        if (r.usage)
          total =
            r.usage.total_tokens ?? (r.usage.prompt_tokens ?? 0) + (r.usage.completion_tokens ?? 0);
        const c = r.choices.find((c) => (c.index ?? 0) === 0);
        if (c?.delta.refusal || c?.finish_reason === 'content_filter')
          throw new ProviderError('refusal');
        if (c?.finish_reason) finish = c.finish_reason;
        if (c?.delta.content) {
          text += c.delta.content;
          if (text.length > 200000) throw new ProviderError('stream_limit');
          yield { sequence: ++sequence, text: c.delta.content };
        }
      }
      input.signal?.throwIfAborted();
      if (!done || !finish) throw new ProviderError('stream_incomplete');
      return {
        text,
        tokens: total,
        incomplete: finish === 'length',
        streamed: true,
        usage: observed,
      };
    } catch (e) {
      input.signal?.throwIfAborted();
      if (sequence > 0)
        throw new StreamProviderError(e instanceof ProviderError ? e.code : 'stream_failed');
      throw e;
    }
  }
}
