export class Lifecycle {
  readonly abort = new AbortController();
  private pending = new Set<Promise<unknown>>();
  private closers: (() => void | Promise<void>)[] = [];
  private stopping = false;
  private completion?: Promise<void>;
  track<T>(job: Promise<T>): Promise<T> {
    if (this.stopping) throw Error('Service stopping');
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job)).catch(() => {});
    return job;
  }
  onClose(close: () => void | Promise<void>) {
    this.closers.push(close);
  }
  stop() {
    if (this.completion) return this.completion;
    this.stopping = true;
    this.abort.abort();
    return (this.completion = (async () => {
      await Promise.allSettled([...this.pending]);
      const errors: unknown[] = [];
      for (const close of this.closers.reverse()) {
        try {
          await close();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Shutdown failed');
    })());
  }
}
