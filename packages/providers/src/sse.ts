import { ProviderError } from './http.js';
export async function* sseData(response: Response, signal?: AbortSignal) {
  if (!response.body) throw new ProviderError('invalid_stream');
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    bytes = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) {
        buffer += decoder.decode();
        if (buffer.trim()) throw new ProviderError('stream_incomplete');
        return;
      }
      bytes += chunk.value.byteLength;
      if (bytes > 16 * 1024 * 1024) throw new ProviderError('stream_limit');
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = event
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).replace(/^ /, ''))
          .join('\n');
        if (data) yield data;
      }
      if (buffer.length > 1024 * 1024) throw new ProviderError('stream_limit');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
