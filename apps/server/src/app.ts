import { registerConversationDirectory } from './conversation-directory.js';
import { registerOperations } from './operations.js';
import { registerParticipation } from './participation.js';
import { resolve } from 'node:path';
import { registerBackups } from './backups.js';
import { registerVoice } from './voice.js';
import { registerMedia } from './media.js';
import { registerInstagram } from './instagram.js';
import { registerDevices } from './devices.js';
import { registerAdmin } from './admin.js';
import { registerLinks } from './links.js';
import { registerFeatures } from './features.js';
import { registerRooms } from './rooms.js';
import express, { type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import type { Repository } from '../../../packages/core/src/ports.js';
import type { Engine } from '../../../packages/core/src/engine.js';
import { Auth, type User } from './auth.js';
declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionId?: string;
    }
  }
}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export const owner = (req: Request, _res: Response, next: NextFunction) =>
  req.user?.role === 'owner' ? next() : next(new ApiError(403, 'Owner required'));
export interface AppDependencies {
  signal?: AbortSignal;
  diagnosticSimulation?: boolean;
  instagramDiagnostics?: import('./instagram-diagnostics.js').InstagramDiagnostics;
  providerTransport?: import('../../../packages/providers/src/http.js').Fetch;
  track?: <T>(job: Promise<T>) => Promise<T>;
  store: Repository;
  engine: Engine;
  setupToken: string;
  origin?: string;
  now?: () => number;
  platforms?: import('./platforms.js').PlatformManager;
  instagram?: import('../../../packages/adapters/src/instagram/webhook.js').InstagramWebhook;
  media?: import('../../../packages/storage/src/media.js').MediaService;
  mediaLinks?: import('../../../packages/storage/src/media-links.js').MediaLinks;
  images?: import('../../../packages/core/src/images.js').ImageController;
  speech?: import('../../../packages/core/src/speech.js').SpeechService;
  backups?: import('../../../packages/storage/src/backup.js').Backups;
}
export function tracked(
  deps: AppDependencies,
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): express.RequestHandler {
  return (req, res, next) => {
    if (deps.signal?.aborted) return next(new ApiError(503, 'Service stopping'));
    const task = handler(req, res, next);
    return deps.track ? deps.track(task) : task;
  };
}
export function createApp(deps: AppDependencies) {
  const { store, engine } = deps;
  const now = deps.now ?? (() => Date.now());
  const auth = new Auth(store, deps.setupToken, now);
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    if (deps.signal?.aborted) {
      res.status(503).json({ ok: false, stopping: true });
      return;
    }
    next();
  });
  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.get(
    '/media/:id/:token',
    tracked(deps, async (req, res) => {
      try {
        if (!deps.mediaLinks) throw Error('Unavailable');
        const { media, bytes } = await deps.mediaLinks.read(
          String(req.params.id),
          String(req.params.token),
        );
        res
          .set({
            'Content-Type': media.mime,
            'Content-Disposition': 'inline',
            'Cache-Control': 'no-store',
          })
          .send(bytes);
      } catch {
        res.sendStatus(404);
      }
    }),
  );
  registerInstagram(app, deps);
  app.use(express.json({ limit: '1mb' }));
  app.get('/health', (_req, res) => res.json({ ok: true, service: 'NHS Engine' }));
  app.get('/ready', (_req, res) => res.json({ ok: true }));
  const raw = (req: Request) =>
    req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith('nhs='))
      ?.slice(4);
  app.use('/api/v1', (req, _res, next) => {
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      (req.get('X-NHS-Request') !== '1' || (req.get('origin') && req.get('origin') !== deps.origin))
    )
      return next(new ApiError(403, 'Invalid request origin'));
    const resolved = auth.resolve(raw(req));
    if (resolved) {
      req.user = resolved.user;
      req.sessionId = resolved.session.id;
    }
    next();
  });
  const cookie = (res: Response, value: string) =>
    res.cookie('nhs', value, {
      httpOnly: true,
      sameSite: 'strict',
      secure: deps.origin?.startsWith('https://') ?? false,
      maxAge: 7 * 86400000,
      path: '/',
    });
  const credentials = z.object({
    name: z.string().min(1).max(80),
    password: z.string().min(12).max(256),
  });
  const failures = new Map<string, { count: number; reset: number }>();
  app.get('/api/v1/session', (req, res) =>
    res.json({
      user: req.user ? auth.publicUser(req.user) : null,
      setupRequired: store.list('users').length === 0,
    }),
  );
  app.post('/api/v1/session', (req, res) => {
    const key = req.ip ?? 'local';
    const f = failures.get(key);
    if (f && f.reset > now() && f.count >= 10) throw new ApiError(429, 'Try again later');
    const input = credentials.parse(req.body);
    try {
      const result = auth.login(input.name, input.password);
      failures.delete(key);
      cookie(res, result.token);
      res.json(result.user);
    } catch {
      failures.set(key, { count: (f && f.reset > now() ? f.count : 0) + 1, reset: now() + 60000 });
      throw new ApiError(401, 'Invalid credentials');
    }
  });
  app.post('/api/v1/session/setup', (req, res) => {
    const input = credentials
      .extend({ setupToken: z.string().min(1) })
      .strict()
      .parse(req.body);
    auth.setup(input.setupToken, input.name, input.password);
    const result = auth.login(input.name, input.password);
    cookie(res, result.token);
    res.status(201).json(result.user);
  });
  app.post('/api/v1/invites/accept', (req, res) => {
    const input = credentials
      .extend({ token: z.string().min(1) })
      .strict()
      .parse(req.body);
    auth.accept(input.token, input.name, input.password);
    res.status(201).json({ ok: true });
  });
  app.use('/api/v1', (req, _res, next) =>
    req.user ? next() : next(new ApiError(401, 'Login required')),
  );
  app.delete('/api/v1/session', (req, res) => {
    auth.logout(raw(req) ?? '');
    engine.clearTemporary(req.user!.id);
    deps.media?.clearTemporary(req.user!.id);
    res.clearCookie('nhs', { path: '/' }).json({ ok: true });
  });
  app.post('/api/v1/invites', owner, (req, res) =>
    res.status(201).json({ token: auth.invite(req.user!.id), expiresIn: 86400 }),
  );
  registerBackups(app, deps);
  registerMedia(app, deps);
  registerVoice(app, deps);
  registerRooms(app, deps);
  registerConversationDirectory(app, deps);
  const { schedules } = registerFeatures(app, deps);
  registerDevices(app, deps);
  registerParticipation(app, deps);
  registerOperations(app, deps);
  registerLinks(app, deps);
  registerAdmin(app, deps);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      error instanceof ApiError ? error.status : error instanceof z.ZodError ? 400 : 400;
    res.status(status).json({
      error:
        error instanceof ApiError
          ? error.message
          : status === 400
            ? 'Invalid request'
            : 'Internal error',
    });
  });
  app.use(express.static(resolve('apps/web/dist'), { index: 'index.html' }));
  return { app, auth, schedules };
}
