import { runtimeModelStatus } from './runtime-model-status.js';
import { InstagramDiagnostics } from './instagram-diagnostics.js';
import { ModelDiagnostics } from './model-diagnostics.js';
import { Fallbacks } from '../../../packages/core/src/fallbacks.js';
import { BudgetService, budgetLimitsSchema } from '../../../packages/core/src/budgets.js';
import { Pricebook } from '../../../packages/core/src/pricing.js';
import { usageTotals, type UsageRecord } from '../../../packages/core/src/usage.js';
import { ModelRoutes } from '../../../packages/core/src/model-routing.js';
import {
  compatibleConnection,
  compatibleConnectionSchema,
} from '../../../packages/core/src/compatible-models.js';
import {
  ollamaConnection,
  ollamaConnectionSchema,
} from '../../../packages/core/src/local-models.js';
import { OllamaProvider } from '../../../packages/providers/src/ollama.js';
import { ModelCatalog, modelEntrySchema } from '../../../packages/core/src/models.js';
import { Timezones, timezoneSchema } from '../../../packages/core/src/timezones.js';
import { embeddingConfigSchema, embeddingConfig } from '../../../packages/core/src/embeddings.js';
import { ParticipationDiagnostics } from '../../../packages/core/src/participation-diagnostics.js';
import {
  classifierConfigSchema,
  ModelAssistedAutonomy,
} from '../../../packages/core/src/model-autonomy.js';
import { effectiveSettings } from '../../../packages/core/src/effective-settings.js';
import { CharacterCatalog } from '../../../packages/core/src/characters.js';
import type { Room } from '../../../packages/core/src/ports.js';
import { isMember } from '../../../packages/core/src/scopes.js';
import { tracked } from './app.js';
import type { Express } from 'express';
import { z } from 'zod';
import { owner, type AppDependencies, ApiError } from './app.js';
import { param } from './rooms.js';
import type { Usage } from '../../../packages/providers/src/governance.js';
import type { OutboxRecord } from '../../../packages/core/src/outbox.js';
import type { Turn } from '../../../packages/core/src/engine.js';
import { permissionChange } from '../../../packages/core/src/links.js';
export function registerAdmin(app: Express, deps: AppDependencies) {
  const { store, engine } = deps;
  const diagnostics = new ModelDiagnostics(deps);
  const instagramDiagnostics = deps.instagramDiagnostics ?? new InstagramDiagnostics();
  app.get('/api/v1/admin/instagram/diagnostics', owner, (_req, res) =>
    res.json(instagramDiagnostics.snapshot()),
  );
  app.post(
    '/api/v1/admin/instagram/diagnostics',
    owner,
    tracked(deps, async (req, res) => {
      const input = z
        .object({
          mode: z.enum(['mock', 'account']).default('mock'),
          allowActualRead: z.boolean().default(false),
        })
        .strict()
        .parse(req.body);
      res.json(await instagramDiagnostics.run(input.mode, input.allowActualRead));
    }),
  );
  app.get('/api/v1/admin/models/diagnostics', owner, (_req, res) =>
    res.json(diagnostics.snapshot()),
  );
  app.post(
    '/api/v1/admin/models/:id/test',
    owner,
    tracked(deps, async (req, res) =>
      res.json(await diagnostics.test(req.user!.id, param(req, 'id'), req.body)),
    ),
  );
  app.get('/api/v1/admin/models/fallback', owner, (_req, res) =>
    res.json(new Fallbacks(store).policy()),
  );
  app.put('/api/v1/admin/models/fallback', owner, (req, res) =>
    res.json(new Fallbacks(store).setPolicy(req.body)),
  );
  app.get('/api/v1/models/fallback', (req, res) => {
    const service = new Fallbacks(store);
    res.json({
      serverEnabled: service.policy().enabled,
      consent: service.consent(req.user!.id),
      pairs: service.available(),
    });
  });
  app.put('/api/v1/models/fallback', (req, res) =>
    res.json(new Fallbacks(store).setConsent(req.user!.id, req.body)),
  );
  app.get('/api/v1/admin/budgets', owner, (_req, res) =>
    res.json({ rules: new BudgetService(store).rules(), timezone: new Timezones(store).server() }),
  );
  app.put('/api/v1/admin/budgets', owner, (req, res) =>
    res.json(new BudgetService(store).put(req.body)),
  );
  app.get('/api/v1/budgets', (req, res) => {
    const own = new BudgetService(store).own(req.user!.id, deps.now?.() ?? Date.now());
    res.json({ ...own, usage: usageTotals(own.usage) });
  });
  app.put('/api/v1/budgets', (req, res) => {
    const value = budgetLimitsSchema.parse(req.body);
    res.json(new BudgetService(store).put({ ...value, scope: 'personal', actorId: req.user!.id }));
  });
  app.get('/api/v1/admin/pricing', owner, (_req, res) => res.json(new Pricebook(store).list()));
  app.post('/api/v1/admin/pricing', owner, (req, res) =>
    res.status(201).json(new Pricebook(store, deps.now ?? Date.now).add(req.body)),
  );
  const costs = (rows: UsageRecord[], timezone: string) => {
    const prices = new Pricebook(store);
    const group = (period: 'day' | 'month') =>
      prices.groups(rows, timezone, period).map((g) => ({
        period: g.period,
        usage: usageTotals(g.rows),
        estimated: prices.aggregate(g.rows),
      }));
    return {
      timezone,
      usage: usageTotals(rows),
      estimated: prices.aggregate(rows),
      daily: group('day'),
      monthly: group('month'),
    };
  };
  app.get('/api/v1/admin/costs', owner, (req, res) =>
    res.json(
      costs(
        store.list<UsageRecord>('usage'),
        timezoneSchema.parse(
          req.query.timezone ?? new Timezones(store).forActor(req.user!.id).timezone,
        ),
      ),
    ),
  );
  app.get('/api/v1/usage/costs', (req, res) =>
    res.json(
      costs(
        store.list<UsageRecord>('usage').filter((u) => u.actorId === req.user!.id),
        new Timezones(store).forActor(req.user!.id).timezone,
      ),
    ),
  );
  app.get('/api/v1/admin/models/routes', owner, (_req, res) =>
    res.json(new ModelRoutes(store).defaults()),
  );
  app.put('/api/v1/admin/models/routes', owner, (req, res) => {
    const next = new ModelRoutes(store).setDefaults(req.body);
    permissionChange(store);
    res.json(next);
  });
  app.get('/api/v1/admin/models/compatible', owner, (_req, res) =>
    res.json({
      configuration: compatibleConnection(store) ?? null,
      supported: { text: true, stream: true, vision: false, images: false, speech: false },
    }),
  );
  app.put('/api/v1/admin/models/compatible', owner, (req, res) => {
    const value = compatibleConnectionSchema.parse(req.body);
    store.put('settings', { id: 'compatible-connection', value });
    new ModelCatalog(store).put({
      id: 'compatible-selected',
      provider: 'openai-compatible',
      modelId: value.model,
      family: 'text',
      tasks: ['text', 'classification', 'summary', 'extraction'],
      stream: value.stream,
    });
    permissionChange(store);
    res.json(value);
  });
  app.get('/api/v1/admin/models/ollama', owner, (_req, res) => res.json(ollamaConnection(store)));
  app.post(
    '/api/v1/admin/models/ollama/status',
    owner,
    tracked(deps, async (_req, res) =>
      res.json(
        await new OllamaProvider(ollamaConnection(store), deps.providerTransport).status(
          deps.signal,
        ),
      ),
    ),
  );
  app.put(
    '/api/v1/admin/models/ollama',
    owner,
    tracked(deps, async (req, res) => {
      const value = ollamaConnectionSchema.parse(req.body),
        provider = new OllamaProvider(value, deps.providerTransport);
      const models = await provider.models(deps.signal);
      if (!models.some((m) => m.name === value.model))
        throw new ApiError(
          400,
          'Select an installed local model; automatic downloads are disabled',
        );
      store.put('settings', { id: 'ollama-connection', value });
      new ModelCatalog(store).put({
        id: 'ollama-selected',
        provider: 'ollama',
        modelId: value.model,
        family: 'text',
        tasks: ['text', 'classification', 'summary', 'extraction'],
        vision: value.vision,
      });
      permissionChange(store);
      res.json(value);
    }),
  );
  app.get('/api/v1/admin/models', owner, (_req, res) => {
    const current = runtimeModelStatus(engine, store);
    const models = new ModelCatalog(store);
    models.syncText(engine.provider);
    const image = deps.images?.provider;
    if (image?.model)
      models.put(
        {
          id: 'runtime-image',
          provider: image.name,
          modelId: image.model,
          family: 'image',
          tasks: ['image'],
        },
        true,
      );
    else {
      const prior = models.list().find((m) => m.id === 'runtime-image');
      if (prior) models.put({ ...prior, enabled: false }, true);
    }
    const embedding = embeddingConfig(store);
    models.put(
      {
        id: 'runtime-embedding',
        provider: 'ollama',
        modelId: embedding.model,
        family: 'embedding',
        tasks: ['embedding'],
        enabled: embedding.enabled,
      },
      true,
    );
    for (const task of ['stt', 'tts'] as const) {
      const p = deps.speech?.[task];
      if (p?.modelId)
        models.put(
          {
            id: 'runtime-' + task,
            provider: p.name,
            modelId: p.modelId,
            family: 'speech',
            tasks: [task],
            enabled: deps.speech?.status()[task === 'stt' ? 'input' : 'output'] ?? false,
          },
          true,
        );
      else {
        const prior = models.list().find((m) => m.id === 'runtime-' + task);
        if (prior) models.put({ ...prior, enabled: false }, true);
      }
    }
    res.json({
      models: models.list(),
      current: {
        provider: current.provider,
        modelId: current.modelRouteAvailable ? current.model : null,
        vision: current.vision,
        routeAvailable: current.modelRouteAvailable,
      },
    });
  });
  app.put('/api/v1/admin/models/:id', owner, (req, res) => {
    const entry = modelEntrySchema.parse(req.body);
    if (entry.id !== param(req, 'id')) throw new ApiError(400, 'Immutable model catalog ID');
    res.json(new ModelCatalog(store).put(entry));
  });
  app.get('/api/v1/admin/images', owner, (_req, res) => {
    if (!deps.images?.management) throw new ApiError(503, 'Image runtime unavailable');
    res.json(deps.images.management.read());
  });
  app.put('/api/v1/admin/images', owner, (req, res) => {
    if (!deps.images?.management) throw new ApiError(503, 'Image runtime unavailable');
    const view = deps.images.management.update(req.body);
    permissionChange(store);
    res.json(view);
  });
  app.get('/api/v1/admin/embeddings', owner, (_req, res) => res.json(embeddingConfig(store)));
  app.put('/api/v1/admin/embeddings', owner, (req, res) => {
    const value = embeddingConfigSchema.parse(req.body);
    store.put('settings', { id: 'local-embeddings', value });
    res.json(value);
  });
  app.get('/api/v1/admin/participation/classifier', owner, (_req, res) =>
    res.json(new ModelAssistedAutonomy(store, engine.provider, engine.clock).config()),
  );
  app.put('/api/v1/admin/participation/classifier', owner, (req, res) => {
    const value = classifierConfigSchema.parse(req.body);
    store.put('settings', { id: 'autonomy-classifier', value });
    permissionChange(store);
    res.json(value);
  });
  app.get('/api/v1/admin/participation/decisions', owner, (req, res) => {
    const roomId = typeof req.query.roomId === 'string' ? req.query.roomId : undefined;
    if (roomId && !store.get('rooms', roomId)) throw new ApiError(404, 'Room not found');
    res.json(new ParticipationDiagnostics(store).recent(engine.clock.now(), roomId));
  });
  app.post(
    '/api/v1/admin/platforms/:platform/reconnect',
    owner,
    tracked(deps, async (req, res) => {
      const platform = z.enum(['discord', 'instagram']).parse(param(req, 'platform')),
        input = z
          .object({ delayMs: z.number().int().min(0).max(30000).default(1000) })
          .strict()
          .parse(req.body);
      if (!deps.platforms) throw new ApiError(400, 'Platform runtime unavailable');
      await deps.platforms.reconnect(platform, input.delayMs);
      res.json(deps.platforms.snapshot()[platform]);
    }),
  );
  app.get('/api/v1/admin/status', owner, (req, res) =>
    res.json({
      effectiveRooms: store.list<Room>('rooms').map((room) => {
        const effective = effectiveSettings(
          store,
          room,
          new CharacterCatalog(store).revision(room.characterId, room.revision),
        );
        return {
          roomId: room.id,
          name: isMember(store, room.id, req.user!.id) ? room.name : '비공개 대화',
          platform: room.platform,
          characterId: effective.characterId,
          mode: effective.participation.mode,
          modeSource: effective.participation.source,
          length: effective.style.length,
          relation: effective.style.relation,
          enabled: effective.enabled,
          images: effective.images.enabled,
        };
      }),
      service: 'NHS Engine',
      ...runtimeModelStatus(engine, store),
      interruptedRequests: store
        .list<{ id: string; reasonCode?: string }>('inbox')
        .filter((x) => x.reasonCode === 'interrupted_generation').length,
      platforms:
        deps.platforms?.snapshot() ??
        Object.fromEntries(
          ['web', 'discord', 'instagram'].map((p) => [
            p,
            {
              enabled:
                store.get<{ id: string; enabled: boolean }>('settings', 'platform:' + p)
                  ?.enabled !== false,
              connection: p === 'web' ? 'local' : 'unverified',
            },
          ]),
        ),
      uncertainDeliveries: store.list<OutboxRecord>('outbox').filter((x) => x.status === 'unknown')
        .length,
    }),
  );
  app.get('/api/v1/admin/settings', owner, (_req, res) =>
    res.json({
      serverTimezone: new Timezones(store).server(),
      rating: store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
      limits: store.get('settings', 'usage-limits') ?? { dailyCalls: 100 },
      generation: store.get('settings', 'generation') ?? { maxTokens: 700 },
      images: {
        enabled:
          store.get<{ id: string; value: boolean }>('settings', 'images-enabled')?.value ?? false,
        configured: Boolean(deps.images?.provider),
        provider: deps.images?.provider?.name ?? 'disabled',
        dailyLimit: deps.images?.dailyLimit ?? 10,
      },
    }),
  );
  app.patch(
    '/api/v1/admin/settings',
    owner,
    tracked(deps, async (req, res) => {
      const input = z
        .object({
          imagesEnabled: z.boolean().optional(),
          serverTimezone: timezoneSchema.optional(),
          rating: z.union([z.literal(0), z.literal(12), z.literal(15), z.literal(17)]).optional(),
          dailyCalls: z.number().int().min(1).max(100000).optional(),
          maxTokens: z.number().int().min(80).max(16384).optional(),
          platform: z.enum(['web', 'discord', 'instagram']).optional(),
          enabled: z.boolean().optional(),
        })
        .strict()
        .parse(req.body);
      store.transaction(() => {
        if (input.serverTimezone) new Timezones(store).setServer(input.serverTimezone);
        if (input.imagesEnabled !== undefined)
          store.put('settings', { id: 'images-enabled', value: input.imagesEnabled });
        if (input.rating !== undefined)
          store.put('settings', { id: 'server-rating', value: input.rating });
        if (input.dailyCalls !== undefined)
          store.put('settings', { id: 'usage-limits', dailyCalls: input.dailyCalls });
        if (input.maxTokens !== undefined)
          store.put('settings', { id: 'generation', maxTokens: input.maxTokens });
        if (input.platform && input.enabled !== undefined)
          store.put('settings', { id: 'platform:' + input.platform, enabled: input.enabled });
        permissionChange(store);
      });
      if (input.platform && input.enabled !== undefined)
        await deps.platforms?.setEnabled(input.platform, input.enabled);
      res.json({ ok: true });
    }),
  );
  app.get('/api/v1/admin/usage', owner, (_req, res) => {
    const usage = store.list<Usage>('usage');
    res.json({
      calls: usage.length,
      totals: usageTotals(usage),
      records: usage.slice(-1000).map((u) => ({
        id: u.id,
        provider: u.provider,
        model: u.model ?? null,
        task: u.task ?? null,
        actorId: u.actorId,
        requestId: u.requestId,
        at: u.at,
        status: u.status,
        inputTokens: u.inputTokens ?? null,
        outputTokens: u.outputTokens ?? null,
        totalTokens: u.totalTokens ?? null,
        images: u.images ?? null,
        audioSeconds: u.audioSeconds ?? null,
        source: u.source ?? 'unavailable',
        durationMs: u.durationMs ?? null,
        category: u.category,
      })),
      tokens: usage.reduce((s, u) => s + (u.tokens ?? 0), 0),
      currencyCost: null,
      byProvider: Object.fromEntries(
        [...new Set(usage.map((u) => u.provider))].map((p) => [
          p,
          {
            tokens: usage.filter((u) => u.provider === p).reduce((s, u) => s + (u.tokens ?? 0), 0),
            ...usageTotals(usage.filter((u) => u.provider === p)),
          },
        ]),
      ),
      errors: usage
        .filter((u) => u.status === 'failed')
        .map((u) => ({ id: u.id, provider: u.provider, at: u.at, category: u.category })),
    });
  });
  app.get('/api/v1/usage', (req, res) => {
    const own = store.list<UsageRecord>('usage').filter((u) => u.actorId === req.user!.id);
    res.json({
      totals: usageTotals(own),
      records: own.slice(-100).map((u) => ({
        id: u.id,
        provider: u.provider,
        model: u.model,
        task: u.task,
        at: u.at,
        status: u.status,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        totalTokens: u.totalTokens,
        images: u.images,
        audioSeconds: u.audioSeconds,
        source: u.source,
      })),
    });
  });
  app.get('/api/v1/admin/deliveries', owner, (_req, res) =>
    res.json(
      store.list<OutboxRecord>('outbox').map((x) => ({
        id: x.id,
        status: x.status,
        platform: x.destination.platform,
        remoteId: x.remoteId,
        reasonCode: x.reasonCode,
      })),
    ),
  );
  app.patch('/api/v1/admin/deliveries/:id', owner, (req, res) => {
    const input = z
      .object({ status: z.enum(['sent', 'failed']), remoteId: z.string().max(200).optional() })
      .strict()
      .parse(req.body);
    const action = store.get<OutboxRecord>('outbox', param(req, 'id'));
    if (!action || action.status !== 'unknown')
      throw new ApiError(400, 'Only uncertain delivery can be reconciled');
    store.transaction(() => {
      store.put('outbox', { ...action, ...input, reasonCode: 'operator_reconciled' });
      store.put('deliveries', {
        id: action.id,
        actionId: action.id,
        ...input,
        reasonCode: 'operator_reconciled',
      });
      const turn = store.get<Turn>('turns', action.payloadRef);
      if (turn) store.put('turns', { ...turn, status: input.status });
    });
    res.json({ ok: true, resent: false });
  });
}
