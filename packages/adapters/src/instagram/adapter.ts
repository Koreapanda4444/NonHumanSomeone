import { receiveRemoteMedia, type RemoteAttachment } from '../remote-media.js';
import { deliveryGap } from '../../../core/src/delivery-timing.js';
import { compositionSettings } from '../../../core/src/message-composition.js';
import { platformChunks } from '../../../core/src/message-composition.js';
import { sendFailure } from '../../../core/src/failures.js';
import { actorFor } from '../../../core/src/scopes.js';
import { DeliveryCancelled } from '../../../core/src/outbox.js';
import type { MediaService } from '../../../storage/src/media.js';
import type { MediaLinks } from '../../../storage/src/media-links.js';
import type { Turn } from '../../../core/src/engine.js';
import type { Engine } from '../../../core/src/engine.js';
import { eventKey, type IncomingEvent } from '../../../core/src/types.js';
import { InstagramWebhook, type InstagramReceipt } from './webhook.js';
import { InstagramClient } from './client.js';
export class InstagramAdapter {
  private busy = false;
  private stopped = false;
  private abort = new AbortController();
  private pending = new Map<string, Promise<Turn | undefined>>();
  private drainTask?: Promise<void>;
  private media?: MediaService;
  private mediaLinks?: MediaLinks;
  private imageVerified = false;
  constructor(
    readonly engine: Engine,
    readonly webhook: InstagramWebhook,
    readonly clients: Map<string, InstagramClient>,
    readonly mediaTransport: typeof fetch = fetch,
  ) {
    for (const r of engine.store.list<InstagramReceipt>('inbox'))
      if (r.id.startsWith('instagram-webhook:') && r.status === 'processing')
        engine.store.put('inbox', {
          ...r,
          status: engine.store.get('inbox', eventKey(r.event)) ? 'done' : 'received',
        });
  }
  attachMedia(media: MediaService, links: MediaLinks | undefined, verified: boolean) {
    this.media = media;
    this.mediaLinks = links;
    this.imageVerified = verified;
  }
  imageStatus(event: IncomingEvent) {
    const reason =
      this.stopped || this.engine.isStopping
        ? 'stopping'
        : !this.webhook.enabled()
          ? 'platform_disabled'
          : !this.clients.has(event.accountId)
            ? 'receiving_account_unconfigured'
            : !this.media
              ? 'receive_storage_unconfigured'
              : !this.mediaLinks
                ? 'public_media_url_unconfigured'
                : !this.imageVerified
                  ? 'send_permission_unverified'
                  : this.engine.clock.now() - this.webhook.lastInboundAt(event) >= 86400000
                    ? 'response_window_expired'
                    : undefined;
    return {
      receive: this.media ? 'configured' : 'unconfigured',
      send: reason ? 'unavailable' : 'configured',
      reason,
    };
  }
  canSendImages(event: IncomingEvent) {
    return this.imageStatus(event).send === 'configured';
  }
  async sendImages(event: IncomingEvent, turn: Turn) {
    if (!this.canSendImages(event))
      throw new DeliveryCancelled('Instagram image destination unavailable');
    const client = this.clients.get(event.accountId)!,
      actor = actorFor(this.engine.store, event);
    let remoteId = '';
    for (const [index, mediaId] of (turn.attachmentIds ?? []).entries()) {
      const id = turn.id + ':image:' + index;
      const existing = this.engine.store.get<import('../../../core/src/outbox.js').OutboxRecord>(
        'outbox',
        id,
      );
      if (existing?.status === 'sent') {
        remoteId = existing.remoteId ?? remoteId;
        continue;
      }
      if (!this.engine.deliveryAllowed(turn) || !this.canSendImages(event))
        throw new DeliveryCancelled('Image revoked');
      // Read verifies current ownership, room permission and expiry before publishing a short link.
      await this.media!.read(actor, mediaId);
      const url = this.mediaLinks!.issue(actor, mediaId),
        abort = new AbortController();
      const allowed = () => this.canSendImages(event) && this.engine.deliveryAllowed(turn);
      const check = () => {
        if (!allowed()) abort.abort();
      };
      const unsubscribe = this.engine.progress.subscribe((p) => {
        if (p.turnId === turn.id) check();
      });
      const timer = setInterval(check, 50);
      timer.unref();
      try {
        this.engine.outbox.enqueue(
          {
            actionId: id,
            sourceEventId: eventKey(event),
            destination: {
              platform: 'instagram',
              accountId: event.accountId,
              roomId: event.roomId,
            },
            kind: 'image',
            payloadRef: turn.id,
            policyVersion: turn.policyVersion ?? 1,
          },
          mediaId,
        );
        const result = await this.engine.outbox.dispatch(
          id,
          () =>
            client.sendImage(
              event.senderId,
              url,
              this.webhook.lastInboundAt(event),
              this.engine.clock.now(),
              AbortSignal.any([abort.signal, this.abort.signal]),
            ),
          allowed,
        );
        if (result.status !== 'sent' || !allowed()) {
          this.mediaLinks!.revoke(actor, mediaId, url);
          throw result.status === 'cancelled' || abort.signal.aborted
            ? new DeliveryCancelled('Image revoked')
            : Error('Image delivery unconfirmed');
        }
        remoteId = result.remoteId ?? remoteId;
      } catch (error) {
        this.mediaLinks!.revoke(actor, mediaId, url);
        throw error;
      } finally {
        clearInterval(timer);
        unsubscribe();
      }
    }
    return remoteId;
  }
  async send(event: IncomingEvent, text: string, turn?: Turn) {
    const client = this.clients.get(event.accountId);
    if (!client) throw Error('Receiving account not configured');
    let index = 0,
      remoteId = '';
    for (const part of (turn?.pieces ?? [text]).flatMap((piece) => platformChunks(piece, 1000))) {
      const timing = compositionSettings(this.engine.store, this.engine.roomFor(event).id);
      if (index > 0 && !timing.immediate)
        await deliveryGap(
          timing.gapMs,
          () =>
            !this.stopped && this.webhook.enabled() && (!turn || this.engine.deliveryAllowed(turn)),
        );
      const id = eventKey(event) + ':assistant:part:' + index++;
      this.engine.outbox.enqueue(
        {
          actionId: id,
          sourceEventId: eventKey(event),
          destination: { platform: 'instagram', accountId: event.accountId, roomId: event.roomId },
          kind: 'text',
          payloadRef: eventKey(event) + ':assistant',
          policyVersion: 1,
        },
        part,
      );
      const result = await this.engine.outbox.dispatch(
        id,
        () =>
          client.sendText(
            event.senderId,
            part,
            this.webhook.lastInboundAt(event),
            this.engine.clock.now(),
            this.abort.signal,
          ),
        () =>
          !this.stopped && this.webhook.enabled() && (!turn || this.engine.deliveryAllowed(turn)),
      );
      if (result.status !== 'sent') throw Error('Instagram part unconfirmed');
      remoteId = result.remoteId ?? remoteId;
    }
    return remoteId;
  }
  handle(event: IncomingEvent, remoteAttachments: RemoteAttachment[] = []) {
    const key = eventKey(event),
      old = this.pending.get(key);
    if (old) return old;
    const work = this.process(event, remoteAttachments).finally(() => this.pending.delete(key));
    this.pending.set(key, work);
    return work;
  }
  private async process(event: IncomingEvent, remoteAttachments: RemoteAttachment[]) {
    if (this.stopped || this.engine.isStopping) return;
    if (remoteAttachments.length && !this.engine.inbox.has(event)) {
      event = {
        ...event,
        ...(this.media
          ? await receiveRemoteMedia(
              this.engine,
              this.media,
              event,
              remoteAttachments,
              this.mediaTransport,
              this.abort.signal,
            )
          : {
              attachments: [],
              attachmentIssues: [{ index: 0, reason: '첨부 파일 저장소가 설정되지 않았어.' }],
            }),
      };
    }
    if (this.stopped || this.abort.signal.aborted) return;
    if (event.text.trim().startsWith('!')) {
      await this.send(event, '설정과 기억 관리는 연결한 웹 화면에서 해줘.');
      return;
    }
    const turn = await this.engine.receive(
      event,
      (text, turn) =>
        turn?.attachmentIds?.length ? this.sendImages(event, turn) : this.send(event, text, turn),
      this.abort.signal,
    );
    if (turn && !this.stopped)
      await sendFailure(this.engine, event, turn, (text) => this.send(event, text));
    return turn;
  }
  drain() {
    if (this.drainTask) return this.drainTask;
    const task = this.drainPending().finally(() => {
      if (this.drainTask === task) this.drainTask = undefined;
    });
    this.drainTask = task;
    return task;
  }
  stop() {
    this.stopped = true;
    this.abort.abort();
    for (const receipt of this.engine.store.list<InstagramReceipt>('inbox'))
      if (
        receipt.id.startsWith('instagram-webhook:') &&
        this.clients.has(receipt.event.accountId) &&
        ['received', 'processing'].includes(receipt.status)
      )
        this.engine.store.put('inbox', {
          ...receipt,
          status: 'failed',
          remoteAttachments: undefined,
          reasonCode: 'platform_stop',
        });
  }
  async stopAndDrain() {
    this.stop();
    await Promise.allSettled([
      ...this.pending.values(),
      ...(this.drainTask ? [this.drainTask] : []),
    ]);
  }
  stats() {
    return { pending: this.pending.size, draining: Boolean(this.drainTask), stopped: this.stopped };
  }
  private async drainPending() {
    if (this.stopped || this.busy || !this.webhook.enabled() || this.engine.isStopping) return;
    this.busy = true;
    try {
      const groups = new Map<string, InstagramReceipt[]>();
      for (const receipt of this.webhook.pending()) {
        const key = JSON.stringify([receipt.event.accountId, receipt.event.roomId]);
        const group = groups.get(key) ?? [];
        group.push(receipt);
        groups.set(key, group);
      }
      await Promise.all(
        [...groups.values()].map(async (receipts) => {
          for (const candidate of receipts) {
            const receipt = this.engine.store.get<InstagramReceipt>('inbox', candidate.id);
            if (!receipt || receipt.status !== 'received') continue;
            if (this.stopped || !this.webhook.enabled() || this.engine.isStopping) break;
            this.engine.store.put('inbox', { ...receipt, status: 'processing' });
            if (this.engine.clock.now() - this.webhook.lastInboundAt(receipt.event) >= 86400000) {
              this.engine.store.put('inbox', {
                ...receipt,
                status: 'failed',
                reasonCode: 'response_window_expired',
              });
              continue;
            }
            try {
              if (receipt.commandResult) await this.send(receipt.event, receipt.commandResult);
              else await this.handle(receipt.event, receipt.remoteAttachments);
              const current = this.engine.store.get<InstagramReceipt>('inbox', receipt.id);
              if (current?.status === 'processing')
                this.engine.store.put('inbox', {
                  ...current,
                  remoteAttachments: undefined,
                  status: 'done',
                });
            } catch {
              const current = this.engine.store.get<InstagramReceipt>('inbox', receipt.id);
              if (current?.status === 'processing')
                this.engine.store.put('inbox', {
                  ...current,
                  status: 'failed',
                  remoteAttachments: undefined,
                  reasonCode: 'processing_failed',
                });
            }
          }
        }),
      );
    } finally {
      this.busy = false;
    }
  }
}
