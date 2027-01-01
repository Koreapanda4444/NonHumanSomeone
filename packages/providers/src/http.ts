export type Fetch = typeof fetch;
export class ProviderError extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
  ) {
    super(code);
  }
}
export async function post(
  url: string,
  key: string,
  body: unknown,
  transport: Fetch = fetch,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
) {
  signal?.throwIfAborted();
  const response = await transport(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
      : AbortSignal.timeout(30000),
    redirect: 'error',
  });
  await checkProviderResponse(response);
  return response.json() as Promise<unknown>;
}

export async function checkProviderResponse(response: Response) {
  if (!response.ok) {
    let quota = false;
    try {
      const data = (await response.json()) as { error?: { code?: string } };
      quota = /quota|credit|billing/.test(data.error?.code ?? '');
    } catch {}
    throw new ProviderError(
      quota || response.status === 402
        ? 'billing'
        : response.status === 401 || response.status === 403
          ? 'authentication'
          : response.status === 429
            ? 'rate_limit'
            : response.status >= 500
              ? 'transient'
              : 'request',
      response.status,
    );
  }
}
