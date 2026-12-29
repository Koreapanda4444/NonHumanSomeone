import { actorFor as importActor } from '../../../core/src/scopes.js';
import { Outbox, DeliveryRejected, DeliveryCancelled } from '../../../core/src/outbox.js';
import type { IncomingEvent } from '../../../core/src/types.js';
import { eventKey } from '../../../core/src/types.js';
import type { DiscordInput } from './adapter.js';
export function splitText(text: string, limit = 2000) {
  if (limit < 2) throw Error('Chunk limit too small');
  const result: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let at = limit;
    if (/[\uD800-\uDBFF]/.test(rest[at - 1]!)) at--;
    const breakAt = Math.max(rest.lastIndexOf('\n', at - 1), rest.lastIndexOf(' ', at - 1));
    if (breakAt > at / 2) at = breakAt + 1;
    result.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  if (rest) result.push(rest);
  return result;
}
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
) {
  let firstId: string | undefined;
  const root = eventKey(event) + ':assistant';
  for (const [index, chunk] of splitText(text).entries()) {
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
      destination: { platform: 'discord', accountId: event.accountId, roomId: event.roomId },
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
