import { remoteAttachmentSchema, type RemoteAttachment } from '../remote-media.js';
import { Links } from '../../../core/src/links.js';
import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { z } from 'zod';
import type { Repository } from '../../../core/src/ports.js';
import { incomingSchema, eventKey, type IncomingEvent } from '../../../core/src/types.js';
const id = z.string().min(1).max(200);
const message = z.object({
  sender: z.object({ id }),
  recipient: z.object({ id }),
  timestamp: z
    .union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
    .pipe(z.number().int().nonnegative().safe()),
  is_self: z.boolean().optional(),
  read: z.object({ mid: id }).optional(),
  message: z
    .object({
      mid: id,
      text: z.string().max(20000).optional(),
      attachments: z
        .array(
          z.object({
            type: z.string().max(40),
            payload: z.object({ url: z.string().url().max(8000).optional() }),
          }),
        )
        .max(5)
        .optional(),
      is_echo: z.boolean().optional(),
      is_self: z.boolean().optional(),
      is_deleted: z.boolean().optional(),
    })
    .optional(),
});
const payload = z.object({
  object: z.literal('instagram'),
  entry: z
    .array(
      z.object({
        id,
        messaging: z.array(message).max(1000).optional(),
        changes: z
          .array(z.object({ field: z.string(), value: z.unknown() }))
          .max(1000)
          .optional(),
      }),
    )
    .max(1000),
});
export interface InstagramReceipt {
  id: string;
  event: IncomingEvent;
  status: 'received' | 'processing' | 'done' | 'failed';
  receivedAt: number;
  lateArrival?: boolean;
  commandResult?: string;
  remoteAttachments?: RemoteAttachment[];
}
export class InstagramWebhook {
  constructor(
    readonly store: Repository,
    private secret: string,
    private verifyToken: string,
    readonly accounts: Set<string>,
    readonly enabled = () => true,
    private now = () => Date.now(),
  ) {
    if (!secret || !verifyToken || !accounts.size)
      throw Error('Complete Instagram webhook configuration required');
  }
  verifyTokenMatches(value: string) {
    return timingSafeEqual(
      createHash('sha256').update(value).digest(),
      createHash('sha256').update(this.verifyToken).digest(),
    );
  }
  signature(raw: Buffer, signature: string | undefined) {
    if (!signature || !/^sha256=[0-9a-f]{64}$/i.test(signature)) return false;
    const actual = Buffer.from(signature.slice(7), 'hex');
    return timingSafeEqual(actual, createHmac('sha256', this.secret).update(raw).digest());
  }
  accept(raw: Buffer) {
    const body = payload.parse(JSON.parse(raw.toString('utf8')));
    const received: InstagramReceipt[] = [];
    this.store.transaction(() => {
      for (const entry of body.entry) {
        if (!this.accounts.has(entry.id)) throw Error('Receiving account not configured');
        const events = [
          ...(entry.messaging ?? []),
          ...(entry.changes ?? [])
            .filter((c) => ['messages', 'messaging_seen'].includes(c.field))
            .map((c) => message.parse(c.value)),
        ];
        for (const event of events) {
          if (event.is_self || event.sender.id === entry.id) continue;
          if (event.read) {
            if (event.recipient.id !== entry.id || event.timestamp > this.now() + 300000)
              throw Error('Invalid seen event destination');
            const key =
              'instagram-seen:' +
              createHash('sha256')
                .update(
                  JSON.stringify([entry.id, event.sender.id, event.read.mid, event.timestamp]),
                )
                .digest('hex');
            if (!this.store.get('audit', key))
              this.store.put('audit', {
                id: key,
                platform: 'instagram',
                accountId: entry.id,
                senderId: event.sender.id,
                kind: 'seen',
                messageId: event.read.mid,
                at: event.timestamp,
                receivedAt: this.now(),
              });
            continue;
          }
          if (
            !event.message ||
            (!event.message.text && !event.message.attachments?.length) ||
            event.message.is_echo ||
            event.message.is_self ||
            event.message.is_deleted ||
            event.sender.id === entry.id
          )
            continue;
          if (event.recipient.id !== entry.id || event.timestamp > this.now() + 300000)
            throw Error('Invalid receiving account or timestamp');
          const normalized = incomingSchema.parse({
            platform: 'instagram',
            accountId: entry.id,
            eventId: event.message.mid,
            roomId: event.sender.id,
            senderId: event.sender.id,
            occurredAt: event.timestamp,
            text: event.message.text || '첨부파일을 함께 확인해줘.',
            direct: true,
          });
          const stateId = 'instagram-thread:' + JSON.stringify([entry.id, event.sender.id]);
          const previous = this.store.get<{ id: string; lastInboundAt: number }>(
            'settings',
            stateId,
          );
          const lateArrival = Boolean(previous && event.timestamp < previous.lastInboundAt);
          const key = 'instagram-webhook:' + eventKey(normalized);
          if (this.store.get('inbox', key)) continue;
          this.store.put('settings', {
            id: stateId,
            lastInboundAt: Math.max(previous?.lastInboundAt ?? 0, event.timestamp),
          });
          let commandResult: string | undefined;
          const link = normalized.text.trim().match(/^!link\s+(\S+)$/i);
          if (link) {
            try {
              new Links(this.store).verify(link[1]!, normalized, this.now());
              commandResult =
                'DM 소유 확인이 끝났어. 웹에서 정확한 계정을 확인해줘. 기억 공유는 별도 설정이야.';
            } catch {
              commandResult = '연결 코드가 잘못되었거나 만료되었어. 웹에서 새 코드를 발급해줘.';
            }
            normalized.text = '[account verification]';
            normalized.kind = 'command';
          }
          const receipt: InstagramReceipt = {
            id: key,
            event: normalized,
            status: 'received',
            receivedAt: this.now(),
            ...(lateArrival ? { lateArrival: true } : {}),
            ...(event.message.attachments?.length
              ? {
                  remoteAttachments: event.message.attachments.map((a, i) =>
                    remoteAttachmentSchema.parse({
                      url: a.payload.url ?? 'https://unsupported.invalid/',
                      name: 'instagram-' + (i + 1),
                      type: a.type,
                    }),
                  ),
                }
              : {}),
            ...(commandResult ? { commandResult } : {}),
          };
          this.store.put('inbox', receipt);
          received.push(receipt);
        }
      }
    });
    return received;
  }
  lastInboundAt(event: IncomingEvent) {
    const record = this.store.get<{ id: string; lastInboundAt: number }>(
      'settings',
      'instagram-thread:' + JSON.stringify([event.accountId, event.senderId]),
    );
    return Math.min(this.now(), Math.max(event.occurredAt, record?.lastInboundAt ?? 0));
  }
  pending() {
    return this.store
      .list<InstagramReceipt>('inbox')
      .filter((x) => x.id.startsWith('instagram-webhook:') && x.status === 'received')
      .sort(
        (a, b) =>
          a.event.occurredAt - b.event.occurredAt ||
          a.receivedAt - b.receivedAt ||
          a.id.localeCompare(b.id),
      );
  }
}
