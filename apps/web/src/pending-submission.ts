/** One in-memory operation: an unacknowledged retry keeps its identity, a confirmed or changed operation gets a new one. */
export class PendingSubmission {
  private pending?: { signature: string; id: string };
  constructor(private createId: () => string = () => crypto.randomUUID()) {}
  begin(payload: unknown) {
    const signature = JSON.stringify(payload);
    if (this.pending?.signature === signature) return this.pending.id;
    const id = this.createId();
    this.pending = { signature, id };
    return id;
  }
  acknowledge(id: string) {
    if (this.pending?.id === id) this.pending = undefined;
  }
}
