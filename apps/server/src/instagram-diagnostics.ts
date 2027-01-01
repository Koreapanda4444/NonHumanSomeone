import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SqliteRepository } from '../../../packages/storage/src/index.js';
import { Engine } from '../../../packages/core/src/engine.js';
import { MockProvider } from '../../../packages/providers/src/mock.js';
import { InstagramWebhook } from '../../../packages/adapters/src/instagram/webhook.js';
import { InstagramAdapter } from '../../../packages/adapters/src/instagram/adapter.js';
import { InstagramClient } from '../../../packages/adapters/src/instagram/client.js';
export interface InstagramDiagnosticResult {
  mode: 'mock' | 'account';
  status: 'passed' | 'partial' | 'failed' | 'unconfigured';
  simulated: boolean;
  actualReadAttempted: boolean;
  externalAuthenticationVerified: boolean;
  at: number;
  checks: Record<string, string>;
  category: string | null;
  received?: number;
  generated?: number;
  sent?: number;
  liveAccountPermissions: 'unverified' | 'conversation-read-verified';
  liveRoundTrip: 'unverified';
}
export class InstagramDiagnostics {
  private results: { fingerprint: string; result: InstagramDiagnosticResult }[] = [];
  private busy = false;
  constructor(
    readonly environment: () => NodeJS.ProcessEnv = () => process.env,
    readonly transport: typeof fetch = fetch,
    readonly simulated = false,
  ) {}
  private config() {
    const env = this.environment();
    return {
      account: env.INSTAGRAM_ACCOUNT_ID?.trim(),
      token: env.META_ACCESS_TOKEN?.trim(),
      version: env.META_GRAPH_VERSION?.trim(),
      webhook: Boolean(env.META_APP_SECRET && env.META_VERIFY_TOKEN),
      publicMedia: Boolean(env.PUBLIC_MEDIA_BASE_URL?.startsWith('https://')),
      imageDeclared: env.INSTAGRAM_IMAGES_VERIFIED === 'true',
    };
  }
  private fingerprint() {
    const c = this.config();
    return createHash('sha256').update(JSON.stringify(c)).digest('hex');
  }
  snapshot() {
    const c = this.config();
    const missing = [
      ...(!c.account ? ['INSTAGRAM_ACCOUNT_ID'] : []),
      ...(!c.token ? ['META_ACCESS_TOKEN'] : []),
      ...(!c.version || !/^v\d+\.\d+$/.test(c.version) ? ['META_GRAPH_VERSION'] : []),
    ];
    return {
      configuration: missing.length ? 'unconfigured' : 'configured-unverified',
      missing,
      accountId: c.account ?? null,
      webhookConfigured: c.webhook,
      publicMediaConfigured: c.publicMedia,
      imageSendDeclared: c.imageDeclared,
      requiredPermissions: ['instagram_business_basic', 'instagram_business_manage_messages'],
      permissionEnumeration: 'unverified',
      networkChecked: false,
      results: this.results.map((r) => ({
        ...r.result,
        current: r.fingerprint === this.fingerprint(),
      })),
    };
  }
  async run(mode: 'mock' | 'account', allowActualRead = false): Promise<InstagramDiagnosticResult> {
    if (this.busy) throw Error('Instagram diagnostic already running');
    if (mode === 'account' && !allowActualRead)
      throw Error('Explicit read-only account check consent required');
    const fingerprint = this.fingerprint();
    this.busy = true;
    const result: InstagramDiagnosticResult = {
      mode,
      status: 'unconfigured',
      simulated: mode === 'mock' || this.simulated,
      actualReadAttempted: false,
      externalAuthenticationVerified: false,
      at: Date.now(),
      checks: {
        mockRoundTrip: 'unverified',
        accountIdentity: 'unverified',
        conversationRead: 'unverified',
        webhookReceive: 'unverified',
        textSend: 'unverified',
        imageSend: 'unverified',
      },
      category: null,
      liveAccountPermissions: 'unverified',
      liveRoundTrip: 'unverified',
    };
    try {
      if (mode === 'mock') {
        const store = new SqliteRepository(),
          provider = new MockProvider(),
          engine = new Engine(store, provider, { now: () => 1000 });
        try {
          const webhook = new InstagramWebhook(
            store,
            'synthetic',
            'verify',
            new Set(['synthetic-account']),
            () => true,
            () => 1000,
          );
          let sent = 0;
          const client = new InstagramClient(
              'synthetic-account',
              'synthetic-token',
              'v99.0',
              async () => {
                sent++;
                return Response.json({ message_id: 'synthetic-response' });
              },
            ),
            adapter = new InstagramAdapter(
              engine,
              webhook,
              new Map([['synthetic-account', client]]),
            );
          const payload = Buffer.from(
            JSON.stringify({
              object: 'instagram',
              entry: [
                {
                  id: 'synthetic-account',
                  messaging: [
                    {
                      sender: { id: 'synthetic-peer' },
                      recipient: { id: 'synthetic-account' },
                      timestamp: 900,
                      message: { mid: 'synthetic-input', text: '모의 연결 시험' },
                    },
                  ],
                },
              ],
            }),
          );
          webhook.accept(payload);
          webhook.accept(payload);
          await adapter.drain();
          if (sent !== 1 || provider.calls !== 1) throw Error('mock_failed');
          result.status = 'passed';
          result.checks.mockRoundTrip = 'passed';
          result.received = 1;
          result.generated = provider.calls;
          result.sent = sent;
        } finally {
          await engine.shutdown();
          store.close();
        }
      } else {
        const c = this.config();
        if (this.snapshot().missing.length) {
          result.category = 'missing_configuration';
          return result;
        }
        if (!/^[\w-]{1,200}$/.test(c.account!)) {
          result.category = 'invalid_account';
          return result;
        }
        const get = async (path: string) => {
          result.actualReadAttempted = !this.simulated;
          const r = await this.transport(
            `https://graph.instagram.com/${c.version}/${c.account}${path}`,
            {
              method: 'GET',
              headers: { Authorization: `Bearer ${c.token}` },
              signal: AbortSignal.timeout(15000),
              redirect: 'error',
            },
          );
          if (!r.ok)
            throw Error(
              r.status === 401 || r.status === 403
                ? 'authentication_or_permission'
                : r.status === 429
                  ? 'rate_limit'
                  : 'account_read_failed',
            );
          return r.json();
        };
        try {
          const identity = z.object({ id: z.string() }).parse(await get('?fields=id'));
          if (identity.id !== c.account) throw Error('account_mismatch');
          result.checks.accountIdentity = 'passed';
          result.externalAuthenticationVerified = !this.simulated;
          z.object({ data: z.array(z.object({ id: z.string() })).max(50) }).parse(
            await get('/conversations?platform=instagram&fields=id&limit=1'),
          );
          result.checks.conversationRead = 'passed';
          result.liveAccountPermissions = this.simulated
            ? 'unverified'
            : 'conversation-read-verified';
          result.status = 'partial';
        } catch (error) {
          result.category =
            error instanceof Error &&
            [
              'authentication_or_permission',
              'rate_limit',
              'account_read_failed',
              'account_mismatch',
            ].includes(error.message)
              ? error.message
              : 'invalid_or_unavailable_response';
          result.status = result.checks.accountIdentity === 'passed' ? 'partial' : 'failed';
        }
      }
      return result;
    } finally {
      this.busy = false;
      this.results = [
        ...this.results.slice(-9),
        { fingerprint, result: { ...result, checks: { ...result.checks } } },
      ];
    }
  }
}
