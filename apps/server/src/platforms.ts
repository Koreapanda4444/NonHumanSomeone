import type { Repository, Room } from '../../../packages/core/src/ports.js';
import type { Platform } from '../../../packages/core/src/types.js';
import { permissionChange } from '../../../packages/core/src/links.js';
export interface PlatformHandle {
  connection?: string;
  stop: () => void | Promise<void>;
  send: (room: Room, text: string) => Promise<string | void>;
}
export class PlatformManager {
  private drivers = new Map<Platform, () => Promise<PlatformHandle>>();
  private handles = new Map<Platform, PlatformHandle>();
  private states = new Map<Platform, string>([
    ['web', 'local'],
    ['discord', 'unconfigured'],
    ['instagram', 'unconfigured'],
  ]);
  private operations = new Map<Platform, Promise<void>>();
  private stopping = false;
  constructor(readonly store: Repository) {}
  register(platform: Platform, start: () => Promise<PlatformHandle>) {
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
        { enabled: this.enabled(p), connection: this.states.get(p) ?? 'unconfigured' },
      ]),
    );
  }
  async setEnabled(platform: Platform, enabled: boolean) {
    this.store.put('settings', { id: 'platform:' + platform, enabled });
    permissionChange(this.store);
    const work = (this.operations.get(platform) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const previous = this.handles.get(platform);
        if (previous) {
          try {
            await previous.stop();
          } catch {}
          this.handles.delete(platform);
        }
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
        this.states.set(platform, 'starting');
        try {
          const handle = await driver();
          if (!this.enabled(platform)) {
            await handle.stop();
            this.states.set(platform, 'stopped');
            return;
          }
          this.handles.set(platform, handle);
          this.states.set(platform, handle.connection ?? 'connected');
        } catch {
          this.states.set(platform, 'error');
        }
      });
    this.operations.set(platform, work);
    await work;
  }
  async start() {
    this.stopping = false;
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
  async stop() {
    this.stopping = true;
    await Promise.allSettled(this.operations.values());
    for (const handle of this.handles.values()) await handle.stop();
    this.handles.clear();
  }
}
