import { deliveryGap } from '../../../core/src/delivery-timing.js';
import { compositionSettings } from '../../../core/src/message-composition.js';
import { platformChunks } from '../../../core/src/message-composition.js';
import { actorFor as importActor } from '../../../core/src/scopes.js';
import { Outbox, DeliveryRejected, DeliveryCancelled } from '../../../core/src/outbox.js';
import type { IncomingEvent } from '../../../core/src/types.js';
import { eventKey } from '../../../core/src/types.js';
import type { DiscordInput } from './adapter.js';
export const splitText = (text: string, limit = 2000) => platformChunks(text, limit, true);
export function invalidReference(error: unknown) {
  const e = error as { code?: number; rawError?: { errors?: { message_reference?: unknown } } };
  return e.code === 10008 || (e.code === 50035 && Boolean(e.rawError?.errors?.message_reference));
}
export async function replyOrFallback(reply: () => Promise<string>, send: () => Promise<string>) {
  try {
    return await reply();
  } catch (e) {
    if (!invalidReference(e)) throw e;
    return send();
  }
}
export async function sendChunks(
  outbox: Outbox,
  event: IncomingEvent,
  input: DiscordInput,
  text: string,
  allowed: () => boolean = () => true,
  pieces: string[] = [text],
) {
  let firstId: string | undefined;
  const root = eventKey(event) + ':assistant';
  for (const [index, chunk] of pieces.flatMap((piece) => splitText(piece)).entries()) {
    const room = outbox.store
      .list<import('../../../core/src/ports.js').Room>('rooms')
      .find(
        (r) =>
          r.platform === event.platform &&
          r.accountId === event.accountId &&
          (r.externalRoomId ?? r.id) === event.roomId &&
          (r.threadId ?? '') === (event.threadId ?? ''),
      );
    const timing = room ? compositionSettings(outbox.store, room.id) : undefined;
    if (index > 0 && timing && !timing.immediate) await deliveryGap(timing.gapMs, allowed);
    const id = root + ':chunk:' + index;
    outbox.enqueue(
      {
        actionId: id,
        sourceEventId: eventKey(event),
        destination: {
          platform: 'discord',
          accountId: event.accountId,
          roomId: event.roomId,
          ...(event.threadId ? { threadId: event.threadId } : {}),
        },
        kind: 'text',
        payloadRef: root,
        policyVersion: 1,
      },
      chunk,
    );
    const result = await outbox.dispatch(id, () => input.send(chunk, index === 0), allowed);
    if (result.status !== 'sent')
      throw result.status === 'cancelled'
        ? new DeliveryCancelled('Revoked')
        : result.status === 'failed'
          ? new DeliveryRejected('Chunk rejected')
          : Error('Chunk unconfirmed');
    if (!firstId) firstId = result.remoteId;
  }
  return firstId;
}

export async function sendAttachments(
  engine: import('../../../core/src/engine.js').Engine,
  event: IncomingEvent,
  input: DiscordInput,
  turn: import('../../../core/src/engine.js').Turn,
  media: import('../../../storage/src/media.js').MediaService,
) {
  if (!input.sendFiles) throw new DeliveryRejected('Attachments unsupported');
  const actor = importActor(engine.store, event);
  const files = await Promise.all(
    (turn.attachmentIds ?? []).map(async (id) => {
      const result = await media.read(actor, id);
      return { name: result.media.name, bytes: result.bytes };
    }),
  );
  if (!engine.deliveryAllowed(turn)) throw new DeliveryCancelled('Revoked');
  const id = turn.id + ':files';
  engine.outbox.enqueue(
    {
      actionId: id,
      sourceEventId: eventKey(event),
      destination: {
        platform: 'discord',
        accountId: event.accountId,
        roomId: event.roomId,
        ...(event.threadId ? { threadId: event.threadId } : {}),
      },
      kind: 'image',
      payloadRef: turn.id,
      policyVersion: turn.policyVersion ?? 1,
    },
    turn.text,
  );
  const result = await engine.outbox.dispatch(
    id,
    () => input.sendFiles!(turn.text, files),
    () => engine.deliveryAllowed(turn),
  );
  if (result.status !== 'sent')
    throw result.status === 'cancelled'
      ? new DeliveryCancelled('Revoked')
      : Error('Attachment unconfirmed');
  return result.remoteId;
}
