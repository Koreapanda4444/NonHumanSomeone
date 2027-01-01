import { readFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
export const components = [
  'web',
  'discord',
  'instagram',
  'text',
  'image',
  'voice',
  'local',
] as const;
const optionSchema = z
  .object({
    component: z.enum(['all', ...components]).default('all'),
    mode: z.enum(['inspect', 'mock', 'live']).default('inspect'),
    target: z.string().optional(),
    cookieFile: z.string().optional(),
    model: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,63}$/)
      .optional(),
    task: z.enum(['text', 'image', 'stt', 'tts', 'embedding']).optional(),
    room: z.string().optional(),
    media: z.string().uuid().optional(),
    requestId: z.string().uuid().optional(),
    allowCall: z.boolean().default(false),
    allowRead: z.boolean().default(false),
  })
  .strict();
export type IntegrationOptions = z.input<typeof optionSchema>;
type Component = (typeof components)[number];
export function integrationOptions(args: string[]) {
  const input: Record<string, unknown> = {};
  const names: Record<string, string> = {
    'cookie-file': 'cookieFile',
    'request-id': 'requestId',
    'allow-call': 'allowCall',
    'allow-read': 'allowRead',
  };
  for (const arg of args) {
    const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (!match) throw Error('Use named integration options');
    const key = names[match[1]!] ?? match[1]!;
    if (Object.hasOwn(input, key)) throw Error('Duplicate integration option');
    input[key] = ['allowCall', 'allowRead'].includes(key) ? match[2] === undefined : match[2];
  }
  return optionSchema.parse(input);
}
class CheckError extends Error {
  constructor(readonly category: string) {
    super(category);
  }
}
function baseURL(value: string) {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !['http:', 'https:'].includes(url.protocol) ||
    (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw Error('Use an explicit credential-free HTTPS or loopback HTTP test server root');
  return url.href;
}
export async function integrationCheck(
  input: IntegrationOptions,
  dependencies: {
    transport?: typeof fetch;
    readCookie?: (path: string) => string;
    simulated?: boolean;
  } = {},
) {
  const options = optionSchema.parse(input);
  if (options.component === 'all' && options.mode !== 'inspect')
    throw Error('Select one component for an explicit mock or live check');
  if ((options.allowCall || options.allowRead) && options.mode !== 'live')
    throw Error('Actual-call/read consent requires mode=live');
  const target = options.target ? baseURL(options.target) : undefined,
    requestId = options.requestId ?? randomUUID(),
    transport = dependencies.transport ?? fetch,
    cache = new Map<string, Promise<unknown>>();
  let cookie = '';
  const fingerprint = target
    ? createHash('sha256').update(target).digest('hex').slice(0, 12)
    : null;
  type Row = {
    component: Component;
    mode: string;
    status: 'unverified' | 'partial' | 'passed' | 'failed';
    simulated: boolean;
    actualCallAttempted: boolean | 'unknown';
    actualReadAttempted: boolean | 'unknown';
    externalAuthenticationVerified: boolean;
    externalDeliveryVerified: boolean;
    checks: Record<string, unknown>;
    missing: string[];
    category: string | null;
  };
  const rows: Row[] = [];
  async function request(path: string, body?: unknown): Promise<any> {
    if (!target) throw new CheckError('target_required');
    if (!cookie && options.cookieFile) {
      try {
        cookie = (dependencies.readCookie ?? ((p) => readFileSync(p, 'utf8')))(
          options.cookieFile,
        ).trim();
      } catch {
        throw new CheckError('cookie_file_unreadable');
      }
      if (!/^nhs=[A-Za-z0-9_-]{16,512}$/.test(cookie)) throw new CheckError('invalid_cookie_file');
    }
    const action = body !== undefined;
    const work = async () => {
      let response: Response;
      try {
        response = await transport(new URL(path, target), {
          method: action ? 'POST' : 'GET',
          headers: {
            'Content-Type': 'application/json',
            'X-NHS-Request': '1',
            ...(cookie ? { Cookie: cookie } : {}),
          },
          ...(action ? { body: JSON.stringify(body) } : {}),
          redirect: 'error',
          signal: AbortSignal.timeout(action ? 90000 : 10000),
        });
      } catch {
        throw new CheckError('network_unconfirmed');
      }
      if (!response.ok) throw new CheckError('http_' + response.status);
      try {
        return await response.json();
      } catch {
        throw new CheckError('invalid_response');
      }
    };
    if (action) return work();
    if (!cache.has(path)) cache.set(path, work());
    return cache.get(path)!;
  }
  for (const component of options.component === 'all' ? components : [options.component]) {
    const row: Row = {
      component,
      mode: options.mode,
      status: 'unverified',
      simulated: dependencies.simulated === true,
      actualCallAttempted: false,
      actualReadAttempted: false,
      externalAuthenticationVerified: false,
      externalDeliveryVerified: false,
      checks: { roundTrip: 'unverified' },
      missing: [],
      category: null,
    };
    rows.push(row);
    if (!target) {
      row.missing.push('--target');
      continue;
    }
    if (component !== 'web' && !options.cookieFile) row.missing.push('--cookie-file');
    const modelComponent = ['text', 'image', 'voice', 'local'].includes(component);
    if (modelComponent && options.mode !== 'inspect') {
      if (!options.model) row.missing.push('--model');
      if (options.mode === 'live' && !options.allowCall) row.missing.push('--allow-call');
      const task =
        options.task ??
        ({ text: 'text', image: 'image', voice: 'tts', local: 'text' } as const)[
          component as 'text' | 'image' | 'voice' | 'local'
        ];
      if (component === 'voice' && !options.room) row.missing.push('--room');
      if (task === 'stt' && !options.media) row.missing.push('--media');
    }
    if (component === 'instagram' && options.mode === 'live' && !options.allowRead)
      row.missing.push('--allow-read');
    if (row.missing.length) continue;
    let livePosted = false;
    try {
      if (component === 'web') {
        if (options.mode !== 'inspect') {
          row.category = 'use_web_roundtrip_procedure';
          continue;
        }
        const ready = await request('/ready');
        row.checks = {
          readiness: 'passed',
          responseShape: typeof ready,
          chat: 'unverified',
          browser: 'unverified',
        };
        row.status = 'partial';
        continue;
      }
      if (component === 'discord') {
        const status = await request('/api/v1/admin/status');
        row.checks = {
          reportedConnection: status.platforms?.discord?.connection ?? 'unverified',
          nativeRoundTrip: 'unverified',
          roles: 'unverified',
          threads: 'unverified',
          voice: 'unverified',
        };
        row.category = 'native_test_bot_procedure_required';
        continue;
      }
      if (component === 'instagram') {
        if (options.mode === 'inspect') {
          const state = await request('/api/v1/admin/instagram/diagnostics');
          row.checks = {
            configuration: state.configuration ?? 'unverified',
            missing: Array.isArray(state.missing) ? state.missing : [],
            webhookReceive: 'unverified',
            textSend: 'unverified',
            imageSend: 'unverified',
          };
          continue;
        }
        const live = options.mode === 'live';
        livePosted = live;
        const result = await request('/api/v1/admin/instagram/diagnostics', {
          mode: live ? 'account' : 'mock',
          allowActualRead: live,
        });
        row.simulated = result.simulated === true || dependencies.simulated === true;
        row.actualReadAttempted = result.actualReadAttempted === true;
        row.externalAuthenticationVerified =
          !row.simulated && result.externalAuthenticationVerified === true;
        row.checks = {
          ...result.checks,
          liveRoundTrip: 'unverified',
          permissionEnumeration: 'unverified',
        };
        row.status =
          result.status === 'failed'
            ? 'failed'
            : result.status === 'unconfigured'
              ? 'unverified'
              : live
                ? 'partial'
                : 'passed';
        row.category =
          typeof result.category === 'string' && /^[a-z_]{1,80}$/.test(result.category)
            ? result.category
            : null;
        continue;
      }
      await request('/api/v1/admin/models');
      const snapshot = await request('/api/v1/admin/models/diagnostics');
      if (!Array.isArray(snapshot)) throw new CheckError('invalid_response');
      const entries = snapshot.filter((x) =>
        component === 'local'
          ? x.entry?.provider === 'ollama'
          : x.entry?.family ===
            (component === 'image' ? 'image' : component === 'voice' ? 'speech' : 'text'),
      );
      row.checks = {
        models: entries.map((x) => ({
          id: x.entry.id,
          provider: x.entry.provider,
          tasks: x.entry.tasks,
          configured: x.configured === true,
        })),
        inference: 'unverified',
      };
      if (options.mode === 'inspect') continue;
      const entry = entries.find((x) => x.entry.id === options.model),
        task =
          options.task ??
          ({ text: 'text', image: 'image', voice: 'tts', local: 'text' } as const)[
            component as 'text' | 'image' | 'voice' | 'local'
          ];
      if (!entry || !entry.entry.tasks?.includes(task)) {
        row.category = 'model_or_task_unavailable';
        continue;
      }
      if (options.mode === 'live' && (!entry.configured || entry.entry.provider === 'mock')) {
        row.category =
          entry.entry.provider === 'mock' ? 'mock_is_not_live' : 'configuration_unavailable';
        continue;
      }
      livePosted = options.mode === 'live';
      const result = await request('/api/v1/admin/models/' + options.model + '/test', {
        mode: options.mode,
        allowActualCall: options.mode === 'live',
        requestId,
        task,
        ...(options.room ? { roomId: options.room } : {}),
        ...(options.media ? { mediaId: options.media } : {}),
      });
      row.simulated =
        options.mode === 'mock' || dependencies.simulated === true || result.simulated === true;
      row.actualCallAttempted = row.simulated ? false : result.actualCallAttempted === true;
      row.externalAuthenticationVerified =
        !row.simulated && result.externalAuthenticationVerified === true;
      row.status = result.success === true ? 'passed' : 'failed';
      row.category =
        typeof result.category === 'string' && /^[a-z_]{1,80}$/.test(result.category)
          ? result.category
          : null;
      row.checks = {
        model: options.model,
        provider: entry.entry.provider,
        task,
        ...Object.fromEntries(
          Object.entries(result.checks ?? {}).filter(
            ([key, value]) =>
              /^[a-zA-Z]{1,64}$/.test(key) &&
              (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))),
          ),
        ),
        device: 'unverified',
        externalDelivery: 'unverified',
        quality: 'unverified',
      };
    } catch (error) {
      row.status = 'failed';
      row.category = error instanceof CheckError ? error.category : 'invalid_response';
      if (livePosted && row.category === 'network_unconfirmed') {
        if (component === 'instagram') row.actualReadAttempted = 'unknown';
        else row.actualCallAttempted = 'unknown';
      }
    }
  }
  return {
    format: 1,
    at: new Date().toISOString(),
    requestId,
    targetFingerprint: fingerprint,
    summary: Object.fromEntries(
      ['passed', 'partial', 'unverified', 'failed'].map((s) => [
        s,
        rows.filter((r) => r.status === s).length,
      ]),
    ),
    results: rows,
    procedure: 'ops/integration-checks.md',
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await integrationCheck(integrationOptions(process.argv.slice(2)));
    console.log(JSON.stringify(result, null, 2));
    if (result.results.some((r) => r.status === 'failed')) process.exitCode = 1;
  } catch {
    console.error(
      'Invalid integration options; see ops/integration-checks.md. No implicit live check was performed.',
    );
    process.exitCode = 1;
  }
}
