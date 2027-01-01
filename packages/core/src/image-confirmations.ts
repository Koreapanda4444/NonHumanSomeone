import type { Repository, Room } from './ports.js';
import type { IncomingEvent } from './types.js';
import type { Turn } from './engine.js';
import { actorFor } from './scopes.js';
import type { ImageResult } from './images.js';
export interface ImageConfirmation {
  kind: 'image';
  text: string;
  expiresAt?: number;
  state?: 'pending' | 'consumed' | 'cancelled' | 'expired';
  requestId?: string;
}
interface Followup {
  turn: Turn;
  action: 'confirm' | 'cancel' | 'uncertain' | 'expired' | 'used' | 'other';
}
/** Uses delivered proposals already in the scoped conversation, without a second copy of private text. */
export class ImageConfirmations {
  constructor(private store: Repository) {}
  cancel(actorId: string, room: Room, id: string, now: number) {
    const turn = this.store.get<Turn>('turns', id),
      source = turn ? this.store.get<Turn>('turns', turn.sourceEventId + ':user') : undefined;
    if (
      !turn ||
      turn.roomId !== room.id ||
      turn.deleted ||
      turn.expiresAt <= now ||
      !turn.confirmation ||
      !source ||
      (source.actorId ?? source.senderId) !== actorId
    )
      throw Error('Image proposal unavailable');
    if (turn.confirmation.state && turn.confirmation.state !== 'pending')
      return { state: turn.confirmation.state };
    this.store.put('turns', {
      ...turn,
      confirmation: { ...turn.confirmation, state: 'cancelled' },
    });
    return { state: 'cancelled' };
  }
  inspect(event: IncomingEvent, room: Room, now: number): Followup | undefined {
    if (event.otherTarget || event.bot) return;
    const yes = /^(?:응|ㅇㅇ|네|예|좋아|그래|만들어줘|yes|ok)[.!\s]*$/iu.test(event.text);
    const no = /^(?:아니|아니요|취소|안\s*할래|하지\s*마|no|cancel)[.!\s]*$/iu.test(event.text);
    const uncertain = /^(?:아마|아마도|글쎄|잘\s*모르겠어|음|maybe|모르겠어)[.!?\s]*$/iu.test(
      event.text,
    );
    if (!yes && !no && !uncertain && !event.imageConfirmed) return;
    const actor = actorFor(this.store, event);
    const proposals = this.store
      .list<Turn>('turns')
      .filter(
        (t) =>
          t.roomId === room.id &&
          t.segment === room.segment &&
          t.senderId === room.characterId &&
          t.role === 'assistant' &&
          t.status === 'sent' &&
          !t.deleted &&
          t.confirmation &&
          t.expiresAt > now &&
          t.policyVersion === room.policyVersion &&
          (!event.imageConfirmed || t.confirmation.text === event.text),
      )
      .sort((a, b) => b.sequence - a.sequence);
    const owns = (turn: Turn) => {
      const source = this.store.get<Turn>('turns', turn.sourceEventId + ':user');
      return source && (source.actorId ?? source.senderId) === actor;
    };
    const turn = proposals.find(owns) ?? proposals[0];
    if (!turn) return;
    const confirmation = turn.confirmation!;
    const action = !owns(turn)
      ? 'other'
      : (confirmation.expiresAt ?? turn.at + 120000) <= now
        ? 'expired'
        : confirmation.state && confirmation.state !== 'pending'
          ? 'used'
          : no
            ? 'cancel'
            : uncertain
              ? 'uncertain'
              : 'confirm';
    return { turn, action };
  }
  claim(
    followup: Followup,
    event: IncomingEvent,
    requestId: string,
  ): { event?: IncomingEvent; result?: ImageResult } {
    return this.store.transaction(() => {
      const current = this.store.get<Turn>('turns', followup.turn.id);
      const action =
        current?.confirmation &&
        (!current.confirmation.state || current.confirmation.state === 'pending')
          ? followup.action
          : 'used';
      if (current?.confirmation && ['confirm', 'cancel', 'expired'].includes(action))
        this.store.put('turns', {
          ...current,
          confirmation: {
            ...current.confirmation,
            state:
              action === 'confirm' ? 'consumed' : action === 'cancel' ? 'cancelled' : 'expired',
            requestId,
          },
        });
      if (action === 'confirm' && current?.confirmation)
        return { event: { ...event, text: current.confirmation.text, imageConfirmed: true } };
      const text =
        action === 'cancel'
          ? '이미지 요청을 취소했어.'
          : action === 'uncertain'
            ? '이미지를 만들려면 명확하게 확인해줘. 아직 생성하지 않았어.'
            : action === 'other'
              ? '이미지를 요청한 사람이 확인해줘. 아직 생성하지 않았어.'
              : action === 'expired'
                ? '이미지 확인 시간이 지났어. 원한다면 새로 요청해줘.'
                : '이 이미지 확인은 이미 처리했어. 다시 생성하지 않았어.';
      return { result: { text, tokens: 0 } };
    });
  }
}
