import { DeliveryCancelled } from './outbox.js';
export async function deliveryGap(ms: number, allowed: () => boolean) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!allowed()) throw new DeliveryCancelled('Revoked');
    await new Promise((r) => setTimeout(r, Math.min(50, end - Date.now())));
  }
  if (!allowed()) throw new DeliveryCancelled('Revoked');
}
export class TypingLease {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private pending = false;
  constructor(
    readonly send: () => Promise<void>,
    readonly allowed: () => boolean,
    readonly refreshMs = 8000,
  ) {}
  get active() {
    return this.running;
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => void this.refresh(), this.refreshMs);
    this.timer.unref?.();
    void this.refresh();
  }
  private async refresh() {
    if (!this.running) return;
    if (!this.allowed()) {
      this.stop();
      return;
    }
    if (this.pending) return;
    this.pending = true;
    try {
      await this.send();
    } catch {
      /* A typing failure must not send an extra reply. */
    } finally {
      this.pending = false;
    }
  }
  stop() {
    this.running = false;
    clearInterval(this.timer);
    this.timer = undefined;
  }
}
