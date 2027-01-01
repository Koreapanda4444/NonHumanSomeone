export async function api<T = unknown>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch('/api/v1' + path, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-NHS-Request': '1' },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });
  const result = (await response.json()) as { error?: string };
  if (!response.ok) throw Error(result.error ?? '요청을 처리하지 못했어요.');
  return result as T;
}
export interface User {
  id: string;
  name: string;
  role: 'owner' | 'member';
}
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : '문제가 생겼어요. 다시 시도해 주세요.';
export async function uploadFile(roomId: string, file: File, signal?: AbortSignal) {
  const response = await fetch('/api/v1/media', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-NHS-Request': '1',
      'X-Room-ID': roomId,
      'X-File-Name': encodeURIComponent(file.name),
    },
    body: file,
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error ?? '파일을 업로드하지 못했어요.');
  return result as { id: string; name: string; mime: string };
}
