import type { Repository } from './ports.js';
import type { DeliveryResult, OutgoingAction } from './types.js';
export interface OutboxRecord extends OutgoingAction {
  id: string;
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'unknown' | 'cancelled';
  text: string;
  remoteId?: string;
  reasonCode?: string;
}
export class DeliveryCancelled extends Error {}
export class DeliveryRejected extends Error {
  constructor(
    message = '',
    readonly reasonCode = 'rejected',
  ) {
    super(message);
  }
}
export class Outbox {
  constructor(
    readonly store: Repository,
    recover = true,
  ) {
    for (const x of recover ? store.list<OutboxRecord>('outbox') : [])
      if (x.status === 'sending')
        store.put('outbox', { ...x, status: 'unknown', reasonCode: 'interrupted_delivery' });
  }
  enqueue(action: OutgoingAction, text: string) {
    if (this.store.get('outbox', action.actionId)) return;
    this.store.put('outbox', {
      ...action,
      id: action.actionId,
      status: 'queued',
      text,
    } satisfies OutboxRecord);
  }
  async dispatch(
    id: string,
    send: (record: OutboxRecord) => Promise<string | void>,
    allowed: () => boolean = () => true,
  ): Promise<DeliveryResult> {
    const claim = this.store.transaction(() => {
      const x = this.store.get<OutboxRecord>('outbox', id);
      if (!x) throw Error('Missing action');
      if (x.status !== 'queued') return { record: x, claimed: false };
      const next = { ...x, status: allowed() ? ('sending' as const) : ('cancelled' as const) };
      this.store.put('outbox', next);
      return { record: next, claimed: next.status === 'sending' };
    });
    const record = claim.record;
    if (!claim.claimed)
      return {
        actionId: id,
        ...(record.remoteId ? { remoteId: record.remoteId } : {}),
        ...(record.reasonCode ? { reasonCode: record.reasonCode } : {}),
        status:
          record.status === 'sending' || record.status === 'queued' ? 'unknown' : record.status,
      };
    if (record.status !== 'sending')
      return { actionId: id, status: record.status === 'queued' ? 'unknown' : record.status };
    let result: DeliveryResult;
    try {
      const remoteId = await send(record);
      result = { actionId: id, status: 'sent', ...(remoteId ? { remoteId } : {}) };
    } catch (e) {
      result = {
        actionId: id,
        status:
          e instanceof DeliveryCancelled
            ? 'cancelled'
            : e instanceof DeliveryRejected
              ? 'failed'
              : 'unknown',
        reasonCode: e instanceof DeliveryRejected ? e.reasonCode : 'unconfirmed',
      };
    }
    this.store.transaction(() => {
      const current = this.store.get<OutboxRecord>('outbox', id);
      if (!current) return;
      this.store.put('outbox', { ...current, ...result });
      this.store.put('deliveries', { id, ...result });
    });
    return result;
  }
  cancel(predicate: (r: OutboxRecord) => boolean) {
    for (const r of this.store.list<OutboxRecord>('outbox'))
      if (r.status === 'queued' && predicate(r))
        this.store.put('outbox', { ...r, status: 'cancelled' });
  }
}
