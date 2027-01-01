import type { Repository, Room } from '../../../packages/core/src/ports.js';
import type { Platform } from '../../../packages/core/src/types.js';
import { ConversationSessions } from '../../../packages/core/src/conversation-sessions.js';
import type { OutboxRecord } from '../../../packages/core/src/outbox.js';
export interface PlatformHandle {
  connection?: string;
  stop: () => void | Promise<void>;
  send: (room: Room, text: string) => Promise<string | void>;
}
function abortable<T>(promise: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(Error('Platform operation cancelled'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    const abort = () => {
      done();
      reject(Error('Reconnect cancelled'));
    };
    const timer = setTimeout(() => {
      done();
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
export class PlatformManager {
  private drivers = new Map<Platform, (signal: AbortSignal) => Promise<PlatformHandle>>();
  private handles = new Map<Platform, PlatformHandle>();
  private states = new Map<Platform, string>([
    ['web', 'local'],
    ['discord', 'unconfigured'],
    ['instagram', 'unconfigured'],
  ]);
  private operations = new Map<Platform, Promise<void>>();
  private controllers = new Map<Platform, AbortController>();
  private closed = new WeakSet<PlatformHandle>();
  private stopping = false;
  private completion?: Promise<void>;
  constructor(
    readonly store: Repository,
    readonly invalidate: (platform: Platform) => void = () => {},
  ) {}
  register(platform: Platform, start: (signal: AbortSignal) => Promise<PlatformHandle>) {
    this.drivers.set(platform, start);
    this.states.set(platform, 'stopped');
  }
  enabled(platform: Platform) {
    return (
      !this.stopping &&
      (this.store.get<{ id: string; enabled: boolean }>('settings', 'platform:' + platform)
        ?.enabled ??
        platform === 'web')
    );
  }
  snapshot() {
    return Object.fromEntries(
      (['web', 'discord', 'instagram'] as const).map((p) => [
        p,
        {
          enabled: this.enabled(p),
          connection: this.handles.get(p)?.connection ?? this.states.get(p) ?? 'unconfigured',
        },
      ]),
    );
  }
  stats() {
    return {
      handles: this.handles.size,
      operations: this.operations.size,
      controllers: this.controllers.size,
    };
  }
  private async close(handle: PlatformHandle) {
    if (this.closed.has(handle)) return;
    this.closed.add(handle);
    try {
      await handle.stop();
    } catch {}
  }
  private invalidateScope(platform: Platform) {
    for (const room of this.store.list<Room>('rooms').filter((r) => r.platform === platform)) {
      this.store.put('rooms', { ...room, policyVersion: room.policyVersion + 1 });
      new ConversationSessions(this.store).clearRoom(room.id);
    }
    for (const action of this.store.list<OutboxRecord>('outbox'))
      if (action.destination.platform === platform && action.status === 'queued')
        this.store.put('outbox', { ...action, status: 'cancelled' });
    this.invalidate(platform);
  }
  setEnabled(platform: Platform, enabled: boolean) {
    return this.request(platform, enabled, 0);
  }
  reconnect(platform: Platform, delayMs = 0) {
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 30000)
      throw Error('Reconnect delay must be 0–30000ms');
    return this.request(platform, true, delayMs);
  }
  private async request(platform: Platform, enabled: boolean, delayMs: number) {
    if (this.stopping) return;
    this.store.put('settings', { id: 'platform:' + platform, enabled });
    this.invalidateScope(platform);
    this.controllers.get(platform)?.abort();
    const controller = new AbortController();
    this.controllers.set(platform, controller);
    const previous = this.handles.get(platform);
    this.handles.delete(platform);
    const closing = previous ? this.close(previous) : Promise.resolve();
    const work = (this.operations.get(platform) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await closing;
        const signal = controller.signal;
        if (signal.aborted || this.stopping) return;
        if (!this.enabled(platform)) {
          this.states.set(platform, 'stopped');
          return;
        }
        if (platform === 'web') {
          this.states.set(platform, 'local');
          return;
        }
        const driver = this.drivers.get(platform);
        if (!driver) {
          this.states.set(platform, 'unconfigured');
          return;
        }
        try {
          if (delayMs) {
            this.states.set(platform, 'reconnecting');
            await delay(delayMs, signal);
          }
          signal.throwIfAborted();
          this.states.set(platform, 'starting');
          const startup = driver(signal);
          void startup.then(
            (handle) => {
              if (signal.aborted || this.stopping) void this.close(handle);
            },
            () => {},
          );
          const handle = await abortable(startup, signal);
          if (signal.aborted || !this.enabled(platform)) {
            await this.close(handle);
            return;
          }
          this.handles.set(platform, handle);
          this.states.set(platform, handle.connection ?? 'connected');
        } catch {
          if (!signal.aborted && !this.stopping) this.states.set(platform, 'error');
        }
      });
    this.operations.set(platform, work);
    try {
      await work;
    } finally {
      if (this.operations.get(platform) === work) this.operations.delete(platform);
      if (!this.handles.has(platform) && this.controllers.get(platform) === controller)
        this.controllers.delete(platform);
    }
  }
  async start() {
    if (this.stopping) throw Error('Platform manager already stopped');
    await Promise.all(
      (['web', 'discord', 'instagram'] as const).map((p) => this.setEnabled(p, this.enabled(p))),
    );
  }
  async send(room: Room, text: string, allowed: () => boolean) {
    if (!allowed() || !this.enabled(room.platform)) throw Error('Platform paused');
    if (room.platform === 'web') return 'web:' + Date.now();
    const handle = this.handles.get(room.platform);
    if (!handle) throw Error('Platform unavailable');
    return handle.send(room, text);
  }
  stop() {
    return (this.completion ??= (async () => {
      this.stopping = true;
      for (const controller of this.controllers.values()) controller.abort();
      this.controllers.clear();
      await Promise.allSettled(this.operations.values());
      await Promise.all([...this.handles.values()].map((h) => this.close(h)));
      this.handles.clear();
      for (const p of ['discord', 'instagram'] as const) this.states.set(p, 'stopped');
    })());
  }
}
