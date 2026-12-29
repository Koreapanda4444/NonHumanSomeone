export class Lifecycle {
  readonly abort = new AbortController();
  private pending = new Set<Promise<unknown>>();
  private closers: (() => void | Promise<void>)[] = [];
  private stopping = false;
  track<T>(job: Promise<T>): Promise<T> {
    if (this.stopping) throw Error('Service stopping');
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job)).catch(() => {});
    return job;
  }
  onClose(close: () => void | Promise<void>) {
    this.closers.push(close);
  }
  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    this.abort.abort();
    await Promise.allSettled(this.pending);
    for (const close of this.closers.reverse()) await close();
  }
}
