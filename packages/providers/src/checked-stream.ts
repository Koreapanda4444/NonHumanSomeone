import type { TextProvider, ModelInput, ModelOutput } from '../../core/src/types.js';
import { ProviderError } from './http.js';
export class StartedStreamError extends ProviderError {
  readonly outputStarted = true;
}
/** Receive actual provider deltas. Full-response policy/quality checks run before any body is public. */
export async function consumeStream(
  provider: TextProvider,
  input: ModelInput,
): Promise<ModelOutput> {
  if (!provider.stream) throw new ProviderError('unsupported_stream');
  const iterator = provider.stream(input),
    seen = new Map<number, string>();
  let text = '',
    last = 0;
  try {
    for (;;) {
      input.signal?.throwIfAborted();
      if (input.allowed && !input.allowed()) throw new ProviderError('scope_changed');
      const next = await iterator.next();
      input.signal?.throwIfAborted();
      if (input.allowed && !input.allowed()) throw new ProviderError('scope_changed');
      if (next.done) {
        if (next.value.text !== text) throw new ProviderError('stream_snapshot_mismatch');
        input.onStreamProgress?.({ chunks: last, characters: text.length, state: 'checking' });
        return { ...next.value, streamed: true };
      }
      const chunk = next.value;
      if (!Number.isSafeInteger(chunk.sequence) || chunk.sequence < 1)
        throw new ProviderError('invalid_stream_sequence');
      if (seen.has(chunk.sequence)) {
        if (seen.get(chunk.sequence) !== chunk.text)
          throw new ProviderError('conflicting_stream_chunk');
        continue;
      }
      if (chunk.sequence !== last + 1 || seen.size >= 8192)
        throw new ProviderError('invalid_stream_sequence');
      seen.set(chunk.sequence, chunk.text);
      last = chunk.sequence;
      text += chunk.text;
      if (text.length > 200000) throw new ProviderError('stream_limit');
      if (input.attempts) input.attempts.outputStarted = true;
      input.onStreamProgress?.({ chunks: last, characters: text.length, state: 'receiving' });
    }
  } catch (e) {
    if (last)
      throw new StartedStreamError(
        e instanceof ProviderError ? e.code : input.signal?.aborted ? 'cancelled' : 'stream_failed',
      );
    throw e;
  } finally {
    await iterator.return?.({ text: '', tokens: 0 }).catch(() => {});
  }
}
