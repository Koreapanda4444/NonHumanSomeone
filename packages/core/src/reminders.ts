import type { Engine, Turn } from './engine.js';
import type { Room } from './ports.js';
import type { Schedule } from './schedules.js';
import { incomingSchema } from './types.js';
import { isMember } from './scopes.js';
import { permitted } from './policy.js';
export async function deliverReminder(
  engine: Engine,
  schedule: Schedule,
  allowed: () => boolean,
  send: (room: Room, text: string) => Promise<string | void>,
) {
  const room = engine.store.get<Room>('rooms', schedule.roomId);
  if (
    !room ||
    !allowed() ||
    !isMember(engine.store, room.id, schedule.ownerId) ||
    room.kind === 'temporary'
  )
    throw Error('Schedule destination unavailable');
  const event = incomingSchema.parse({
    eventId: 'schedule:' + schedule.id,
    platform: room.platform,
    accountId: room.accountId,
    roomId: room.externalRoomId ?? room.id,
    threadId: room.threadId,
    senderId: schedule.ownerId,
    occurredAt: engine.clock.now(),
    kind: 'command',
    text: '[scheduled reminder]',
  });
  await engine.inbox.receive(event, async (record) => {
    const text = (schedule.kind === 'followup' ? '요청한 후속 확인: ' : '알림: ') + schedule.text;
    if (!permitted(text, room.rating)) throw Error('Schedule exceeds room ceiling');
    const turn: Turn = {
      id: record.id + ':assistant',
      roomId: room.id,
      senderId: room.characterId,
      role: 'assistant',
      text,
      at: engine.clock.now(),
      segment: room.segment,
      rating: room.rating,
      expiresAt: engine.clock.now() + 30 * 86400000,
      sourceEventId: record.id,
      sequence: record.sequence * 2 + 1,
      status: 'checking',
    };
    engine.store.transaction(() => {
      engine.store.put('turns', turn);
      engine.outbox.enqueue(
        {
          actionId: turn.id,
          sourceEventId: record.id,
          destination: { platform: room.platform, accountId: room.accountId, roomId: event.roomId },
          kind: 'text',
          payloadRef: turn.id,
          policyVersion: room.policyVersion,
        },
        text,
      );
    });
    const delivery = await engine.outbox.dispatch(
      turn.id,
      () => send(room, text),
      () =>
        allowed() && engine.store.get<Room>('rooms', room.id)?.policyVersion === room.policyVersion,
    );
    engine.store.put('turns', { ...turn, status: delivery.status });
    engine.progress.publish({
      roomId: room.id,
      turnId: turn.id,
      status: delivery.status,
      at: engine.clock.now(),
    });
    if (delivery.status !== 'sent') throw Error('Schedule delivery unconfirmed');
  });
}
