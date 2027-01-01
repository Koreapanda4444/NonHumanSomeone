import { createHash } from 'node:crypto';
import type { Repository, Room } from './ports.js';
import type { ModelInput, ModelOutput } from './types.js';
import type { Turn } from './engine.js';
import type { Memory } from './memory.js';
import { canRead, isMember } from './scopes.js';
interface RequestMarker {
  id: string;
  signature: string;
  status: 'pending' | 'done' | 'failed' | 'unknown';
  actorId?: string;
  roomId?: string;
  at: number;
}
export class ModelRequests {
  private pending = new Map<
    string,
    { signature: string; promise: Promise<ModelOutput>; roomId?: string; close: () => void }
  >();
  private temporary = new Map<string, RequestMarker>();
  constructor(
    readonly store: Repository,
    readonly now = () => Date.now(),
  ) {}
  recover() {
    for (const row of this.store.list<RequestMarker>('settings'))
      if (row.id.startsWith('model-request:') && row.status === 'pending')
        this.store.put('settings', { ...row, status: 'unknown' });
  }
  private permissions() {
    return (
      this.store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ?? 0
    );
  }
  guard(input: ModelInput, version = this.permissions()) {
    if (
      input.signal?.aborted ||
      (input.allowed && !input.allowed()) ||
      this.permissions() !== version
    )
      return false;
    const c = input.context;
    if (!c?.roomId) return true;
    const room = this.store.get<Room>('rooms', c.roomId);
    if (
      !room ||
      !c.actorId ||
      !isMember(this.store, room.id, c.actorId) ||
      (c.policyVersion !== undefined && room.policyVersion !== c.policyVersion) ||
      (c.segment !== undefined && room.segment !== c.segment) ||
      (c.characterId && room.characterId !== c.characterId)
    )
      return false;
    if (c.temporary) return true;
    if (
      c.sourceIds?.some((id) => {
        const t = this.store.get<Turn>('turns', id);
        return (
          !t ||
          t.deleted ||
          t.roomId !== room.id ||
          t.segment !== room.segment ||
          t.status !== 'sent' ||
          t.expiresAt <= this.now() ||
          t.rating > (c.cap ?? room.rating)
        );
      })
    )
      return false;
    return !(c.memoryIds ?? []).some((id) => {
      const m = this.store.get<Memory>('memories', id) ?? this.store.get<Memory>('summaries', id);
      return (
        !m ||
        !canRead(this.store, m, {
          actorId: c.actorId!,
          room,
          now: this.now(),
          cap: c.cap ?? room.rating,
          identityId: c.identityId,
        })
      );
    });
  }
  run(
    input: ModelInput,
    model: string,
    work: (allowed: () => boolean) => Promise<ModelOutput>,
  ): Promise<ModelOutput> {
    const version = this.permissions();
    if (!this.guard(input, version)) return Promise.reject(Error('scope_changed'));
    const requestId = input.context?.requestId;
    if (!requestId)
      return work(() => this.guard(input, version)).then((value) => {
        if (!this.guard(input, version)) throw Error('scope_changed');
        return value;
      });
    const id =
        'model-request:' +
        createHash('sha256')
          .update(
            JSON.stringify([input.context?.actorId ?? '', input.purpose ?? 'text', requestId]),
          )
          .digest('hex'),
      signature = createHash('sha256')
        .update(JSON.stringify([model, input.system, input.messages, input.media, input.context]))
        .digest('hex'),
      active = this.pending.get(id);
    if (active)
      return active.signature === signature
        ? active.promise
        : Promise.reject(Error('duplicate_request_changed'));
    const temporary = input.context?.temporary,
      old = temporary ? this.temporary.get(id) : this.store.get<RequestMarker>('settings', id);
    if (old)
      return Promise.reject(
        Error(
          old.signature !== signature
            ? 'duplicate_request_changed'
            : old.status === 'pending'
              ? 'duplicate_request_pending'
              : 'duplicate_request_completed',
        ),
      );
    let closed = false;
    const marker: RequestMarker = {
        id,
        signature,
        status: 'pending',
        actorId: input.context?.actorId,
        roomId: input.context?.roomId,
        at: this.now(),
      },
      put = (row: RequestMarker) => {
        if (temporary) {
          if (!closed) this.temporary.set(id, row);
        } else this.store.put('settings', row);
      };
    put(marker);
    let abortListener: (() => void) | undefined;
    const operation = Promise.resolve().then(() => work(() => this.guard(input, version)));
    const raced = input.signal
      ? Promise.race([
          operation,
          new Promise<never>((_resolve, reject) => {
            abortListener = () => reject(input.signal!.reason ?? Error('cancelled'));
            input.signal!.addEventListener('abort', abortListener, { once: true });
            if (input.signal!.aborted) abortListener();
          }),
        ])
      : operation;
    const promise = raced
      .then((value) => {
        if (closed || !this.guard(input, version)) throw Error('scope_changed');
        put({ ...marker, status: 'done' });
        return value;
      })
      .catch((error) => {
        put({ ...marker, status: 'failed' });
        throw error;
      })
      .finally(() => {
        if (abortListener) input.signal?.removeEventListener('abort', abortListener);
        if (this.pending.get(id)?.promise === promise) this.pending.delete(id);
      });
    this.pending.set(id, {
      signature,
      promise,
      roomId: input.context?.roomId,
      close: () => {
        closed = true;
      },
    });
    return promise;
  }
  clearRoom(roomId: string) {
    for (const [id, active] of this.pending)
      if (active.roomId === roomId) {
        active.close();
        this.pending.delete(id);
      }
    for (const [id, row] of this.temporary) if (row.roomId === roomId) this.temporary.delete(id);
  }
  stats() {
    return {
      pending: this.pending.size,
      temporaryMarkers: this.temporary.size,
      durableMarkers: this.store
        .list<{ id: string }>('settings')
        .filter((r) => r.id.startsWith('model-request:')).length,
      cachedBodies: 0,
    };
  }
}
