/** Drivers must report observed process state, rather than an optimistic stop request. */
export interface SenderProcess {
  running(): Promise<boolean>;
  start(): Promise<void>;
  stop(): Promise<void>;
}
export class Cutover {
  private busy = false;
  constructor(
    private old: SenderProcess,
    private next: SenderProcess,
  ) {}
  private async transfer(from: SenderProcess, to: SenderProcess) {
    if (this.busy) throw Error('Transition already in progress');
    this.busy = true;
    try {
      await from.stop();
      if (await from.running()) throw Error('Previous sender is still running');
      if (await to.running()) throw Error('Destination unexpectedly already running');
      try {
        await to.start();
        if (!(await to.running())) throw Error('Destination did not start');
      } catch (error) {
        await to.stop();
        if (await to.running()) throw Error('Failed destination must be stopped before rollback');
        throw error;
      }
    } finally {
      this.busy = false;
    }
  }
  forward() {
    return this.transfer(this.old, this.next);
  }
  rollback() {
    return this.transfer(this.next, this.old);
  }
}
