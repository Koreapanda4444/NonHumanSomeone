import { replyTargets, quoteReference } from './reply-context.js';
import { AnswerVersions } from './answer-versions.js';
import { answerContext } from './answer-context.js';
import { mutateMessage } from './message-mutations.js';
import { ModelJobs } from './model-jobs.js';
import { Reactions } from './reactions.js';
import { timeReference } from './time-context.js';
import { MemoryIndex } from './embeddings.js';
import { participantsReference } from './participants.js';
import { InteractionHistory } from './interaction-history.js';
import { ConversationPreferences } from './conversation-preferences.js';
import { emotionExpression, emotionStyle, emotionPolish } from './emotion-expression.js';
import { deliveryGap } from './delivery-timing.js';
import { DeliveryCancelled } from './outbox.js';
import { composeMessages, compositionSettings } from './message-composition.js';
import { factReference, consistencyGuidance } from './context-consistency.js';
import { repetitionGuidance, suppressRepetition } from './repetition.js';
import { adaptiveStyle } from './adaptive-style.js';
import { finishIntentReply } from './utterance-intent.js';
import { interpretKorean } from './korean.js';
import { dam } from '../../../characters/dam.js';
import { ParticipationDiagnostics } from './participation-diagnostics.js';
import { topicSignal } from './topic.js';
import { terms } from './search.js';
import { effectiveSettings } from './effective-settings.js';
import { ParticipationModes } from './participation-modes.js';
import { ConversationSessions } from './conversation-sessions.js';
import { ParticipationPreferences } from './participation-preferences.js';
import type { AutonomyPort } from './autonomy.js';
import { participationContext } from './autonomy.js';
import { ModelAssistedAutonomy } from './model-autonomy.js';
import { withResponseBehavior, type ResponseBehavior } from './response-behavior.js';
import { AutonomyQuota } from './autonomy-quota.js';
import {
  eventKey,
  roomKey,
  systemClock,
  type Clock,
  type IncomingEvent,
  type Message,
  type TextProvider,
} from './types.js';
import type { Repository, Room } from './ports.js';
import { ProgressEvents } from './progress.js';
import { decide, relatedFollowup, directedToBot } from './decision.js';
import { conversationTarget } from './conversation-target.js';
import { StateService } from './state.js';
import { SummaryService } from './summaries.js';
import { budgetHistory } from './search.js';
import { MemoryService } from './memory.js';
import { identityKey } from './scopes.js';
import { MemoryRepository } from './transient.js';
import { recent } from './history.js';
import { actorFor, isMember } from './scopes.js';
import { ceiling, classify, permitted } from './policy.js';
import { instructions } from './style.js';
import { CharacterCatalog } from './characters.js';
import { heesu } from '../../../characters/heesu.js';
import { Outbox } from './outbox.js';
import { Inbox, type InboxRecord } from './inbox.js';
import { ImageConfirmations, type ImageConfirmation } from './image-confirmations.js';
export interface Turn extends Message {
  sequence: number;
  localMutation?: {
    kind: 'edit';
    at: number;
    previousId: string;
    externalState: 'not_applicable' | 'unverified';
  };
  status: 'queued' | 'generating' | 'checking' | 'sent' | 'failed' | 'cancelled' | 'unknown';
  sourceEventId: string;
  actorId?: string;
  contextSourceIds?: string[];
  policyVersion?: number;
  permissionVersion?: number;
  memoryIds?: string[];
  reasonCode?: string;
  attachmentIds?: string[];
  confirmation?: ImageConfirmation;
  imageGeneration?: import('./images.js').ImageGeneration;
  regeneratedFrom?: string;
  imported?: boolean;
  timestampPrecision?: 'record';
  participationKind?: 'direct' | 'automatic';
  behavior?: ResponseBehavior;
  autonomous?: boolean;
  pieces?: string[];
  deliveredPieces?: number;
  stateEventId?: string;
  preferenceRevision?: string;
  streamReception?: {
    mode: 'buffered-full-check';
    chunks: number;
    characters: number;
    state: 'receiving' | 'checking' | 'complete' | 'cancelled' | 'failed';
  };
  modelRoute?: import('./types.js').ModelOutput['routing'];
  reactionKind?: 'emoji' | 'gif' | 'sticker';
}
export class Engine {
  private stopped = false;
  get isStopping() {
    return this.stopped;
  }
  private shutdownTask?: Promise<void>;
  private temporaryStops = new Set<Promise<void>>();
  private controllers = new Map<string, AbortController>();
  private cancelled = new Set<string>();
  private temporary = new Map<string, Engine>();
  readonly progress: ProgressEvents;
  readonly inbox: Inbox;
  readonly outbox: Outbox;
  readonly conversations: ConversationSessions;
  readonly autonomy: AutonomyPort;
  readonly autonomyQuota: AutonomyQuota;
  constructor(
    readonly store: Repository,
    readonly provider: TextProvider,
    readonly clock: Clock = systemClock,
    readonly options: {
      embeddings?: () => import('./embeddings.js').EmbeddingPort | undefined;
      ephemeral?: boolean;
      historyLimit?: number;
      ttlDays?: number;
      events?: ProgressEvents;
      scopeCheck?: (turn: Turn) => boolean;
      autonomy?: AutonomyPort;
      image?: (
        event: IncomingEvent,
        room: Room,
        signal: AbortSignal,
        job?: import('./images.js').ImageJobContext,
      ) => Promise<import('./images.js').ImageResult | undefined>;
      mediaAllowed?: (turn: Turn, event: IncomingEvent, room: Room) => boolean;
      reaction?: (
        event: IncomingEvent,
        actorId: string,
        room: Room,
      ) => { text: string; attachmentIds?: string[]; reactionKind?: 'emoji' | 'gif' | 'sticker' };
      prepare?: (
        event: IncomingEvent,
        actorId: string,
        room: Room,
        signal?: AbortSignal,
      ) => Promise<{ text: string; media: { mime: string; data: string }[]; blocked?: string }>;
    } = {},
  ) {
    if (!store.get('characters', 'dam')) new CharacterCatalog(store).create(dam);
    if (!store.get('characters', 'heesu')) new CharacterCatalog(store).create(heesu);
    this.progress = options.events ?? new ProgressEvents(store);
    this.inbox = new Inbox(store);
    this.outbox = new Outbox(store);
    this.conversations = new ConversationSessions(store);
    this.autonomy = options.autonomy ?? new ModelAssistedAutonomy(store, provider, clock);
    this.autonomyQuota = new AutonomyQuota(store);
    this.autonomyQuota.recover();
    this.conversations.clearAll();
    new ParticipationDiagnostics(store).prune(clock.now());
    // A process restart never replays a generation or an uncertain external send.
    for (const item of store.list<InboxRecord>('inbox'))
      if (item.id.startsWith('instagram-webhook:') && item.status === 'received') continue;
      else if (item.status === 'received' || item.status === 'processing')
        store.put('inbox', { ...item, status: 'failed', reasonCode: 'interrupted_generation' });
    for (const turn of store.list<Turn>('turns')) {
      if (!['queued', 'generating', 'checking'].includes(turn.status)) continue;
      const action = store.get<import('./outbox.js').OutboxRecord>('outbox', turn.id);
      const status =
        action?.status === 'unknown' ? 'unknown' : action?.status === 'sent' ? 'sent' : 'failed';
      store.put('turns', { ...turn, status, reasonCode: 'interrupted_generation' });
      if (action?.status === 'queued')
        store.put('outbox', {
          ...action,
          status: 'cancelled',
          reasonCode: 'interrupted_generation',
        });
    }
  }
  private emit(event: Parameters<ProgressEvents['publish']>[0]) {
    if (!this.stopped) this.progress.publish(event, this.options.ephemeral ?? false);
  }
  findTurn(id: string): Turn | undefined {
    return (
      this.store.get<Turn>('turns', id) ??
      [...this.temporary.values()].map((e) => e.findTurn(id)).find(Boolean)
    );
  }
  sourceEvent(id: string): IncomingEvent | undefined {
    return (
      this.store.get<InboxRecord>('inbox', id)?.event ??
      [...this.temporary.values()].map((e) => e.sourceEvent(id)).find(Boolean)
    );
  }
  async drain() {
    await this.inbox.queue.drain();
    for (const e of this.temporary.values()) await e.drain();
  }
  cancelPlatform(platform: IncomingEvent['platform']) {
    for (const engine of new Set([this, ...this.temporary.values()])) {
      for (const turn of engine.store.list<Turn>('turns')) {
        const room = engine.store.get<Room>('rooms', turn.roomId);
        if (
          room?.platform !== platform ||
          turn.role !== 'assistant' ||
          !['queued', 'generating', 'checking', 'delivering'].includes(turn.status)
        )
          continue;
        engine.cancelled.add(turn.sourceEventId);
        engine.controllers.get(turn.id)?.abort();
        engine.store.put('turns', {
          ...turn,
          status: 'cancelled',
          text: '',
          pieces: undefined,
          reasonCode: 'platform_stop',
        });
        engine.conversations.clearRoom(turn.roomId);
      }
      engine.outbox.cancel((action) => action.destination.platform === platform);
    }
  }
  beginShutdown() {
    if (!this.stopped) this.conversations.clearAll();
    this.stopped = true;
    for (const c of this.controllers.values()) c.abort();
    for (const e of this.temporary.values()) e.beginShutdown();
  }
  shutdown() {
    this.beginShutdown();
    return (this.shutdownTask ??= (async () => {
      for (const e of this.temporary.values()) await e.shutdown();
      await Promise.allSettled(this.temporaryStops);
      await this.inbox.queue.drain();
      this.temporary.clear();
    })());
  }

  private automaticStillRelevant(turn: Turn) {
    if (!turn.autonomous) return true;
    const source = this.store.get<InboxRecord>('inbox', turn.sourceEventId);
    if (!source) return false;
    const later = this.store
      .list<Turn>('turns')
      .filter(
        (t) =>
          t.roomId === turn.roomId &&
          t.segment === turn.segment &&
          t.role === 'user' &&
          t.sequence > turn.sequence &&
          !t.deleted,
      );
    return later.every((t) => {
      const e = this.store.get<InboxRecord>('inbox', t.sourceEventId)?.event;
      if (!e || e.bot || !['message', 'audio'].includes(e.kind)) return true;
      if (
        e.otherTarget ||
        e.direct ||
        directedToBot(e) ||
        (e.replyAuthorId && e.replyAuthorId !== e.accountId)
      )
        return false;
      return ['continue', 'answer'].includes(
        topicSignal(e.text, [...terms(source.event.text)], false).relation,
      );
    });
  }
  private partialStillRelevant(turn: Turn) {
    const sent = this.store
      .list<import('./outbox.js').OutboxRecord>('outbox')
      .some((r) => r.payloadRef === turn.id && r.id !== turn.id && r.status === 'sent');
    if (!sent) return true;
    const source = this.sourceEvent(turn.sourceEventId);
    if (!source) return false;
    return this.store
      .list<Turn>('turns')
      .filter(
        (t) =>
          t.roomId === turn.roomId &&
          t.segment === turn.segment &&
          t.role === 'user' &&
          t.sequence > turn.sequence &&
          !t.deleted,
      )
      .every((t) => {
        const e = this.sourceEvent(t.sourceEventId);
        if (!e || e.bot || !['message', 'audio'].includes(e.kind)) return true;
        if (
          e.otherTarget ||
          directedToBot(e) ||
          /^(?:아니|정정|취소|그만|다시)/u.test(e.text.trim())
        )
          return false;
        return ['continue', 'answer'].includes(
          topicSignal(e.text, [...terms(source.text)], false).relation,
        );
      });
  }
  private memoryContextAllowed(turn: Turn) {
    if (!turn.memoryIds?.length) return true;
    const room = this.store.get<Room>('rooms', turn.roomId),
      source = this.sourceEvent(turn.sourceEventId);
    if (!room || !source) return false;
    const character = new CharacterCatalog(this.store).revision(room.characterId, room.revision),
      actorId = actorFor(this.store, source),
      cap = ceiling(
        room.rating,
        character.rating,
        this.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
        this.store.get<{ id: string; value: number }>('settings', 'user-rating:' + actorId)
          ?.value ?? 0,
      ),
      allowed = new Set(
        new MemoryService(this.store)
          .readable({
            actorId,
            room,
            now: this.clock.now(),
            cap,
            identityId: identityKey(source.platform, source.accountId, source.senderId),
          })
          .map((m) => m.id),
      );
    return turn.memoryIds.every((id) => allowed.has(id));
  }
  deliveryAllowed(turn: Turn) {
    const room = this.store.get<Room>('rooms', turn.roomId);
    return Boolean(
      !this.stopped &&
      (!this.options.scopeCheck || this.options.scopeCheck(turn)) &&
      room &&
      this.automaticStillRelevant(turn) &&
      this.partialStillRelevant(turn) &&
      this.memoryContextAllowed(turn) &&
      (() => {
        const source = this.sourceEvent(turn.sourceEventId);
        return (
          source &&
          (source.platform !== 'web' ||
            !source.replyTo ||
            replyTargets(this.store, this.store.list<Turn>('turns'), {
              actorId: actorFor(this.store, source),
              room,
              now: this.clock.now(),
              cap: ceiling(
                room.rating,
                new CharacterCatalog(this.store).revision(room.characterId, room.revision).rating,
                this.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ??
                  0,
                this.store.get<{ id: string; value: number }>(
                  'settings',
                  'user-rating:' + actorFor(this.store, source),
                )?.value ?? 0,
              ),
              identityId: identityKey(source.platform, source.accountId, source.senderId),
            }).some(
              (target) =>
                target.id === source.replyTo && target.id !== turn.sourceEventId + ':user',
            )) &&
          (!this.options.mediaAllowed || this.options.mediaAllowed(turn, source, room)) &&
          (turn.behavior !== 'REACT' ||
            new Reactions(this.store).enabled(actorFor(this.store, source), room)) &&
          isMember(this.store, room.id, actorFor(this.store, source)) &&
          (turn.preferenceRevision === undefined ||
            new ConversationPreferences(this.store).version(actorFor(this.store, source), room) ===
              turn.preferenceRevision)
        );
      })() &&
      new ParticipationModes(this.store).resolve(room).mode !== 'OFF' &&
      (turn.participationKind !== 'automatic' ||
        (() => {
          const source = this.store.get<InboxRecord>('inbox', turn.sourceEventId);
          return (
            source &&
            new ParticipationPreferences(this.store).status(
              actorFor(this.store, source.event),
              room,
            ).automatic
          );
        })()) &&
      room.policyVersion === (turn.policyVersion ?? room.policyVersion) &&
      (this.store.get<{ id: string; value: number }>('settings', 'permissions-version')?.value ??
        0) === (turn.permissionVersion ?? 0) &&
      !this.cancelled.has(turn.sourceEventId) &&
      this.store.get<{ id: string; enabled: boolean }>('settings', 'platform:' + room.platform)
        ?.enabled !== false,
    );
  }
  private async sendWeb(turn: Turn) {
    if ((turn.pieces?.length ?? 0) < 2) return;
    const timing = compositionSettings(this.store, turn.roomId);
    for (const [index, piece] of turn.pieces!.entries()) {
      if (index > 0 && !timing.immediate)
        await deliveryGap(timing.gapMs, () => this.deliveryAllowed(turn));
      const id = turn.id + ':webpiece:' + index;
      this.outbox.enqueue(
        {
          actionId: id,
          sourceEventId: turn.sourceEventId,
          destination: { platform: 'web', accountId: 'local', roomId: turn.roomId },
          kind: 'text',
          payloadRef: turn.id,
          policyVersion: turn.policyVersion ?? 1,
        },
        piece,
      );
      const result = await this.outbox.dispatch(
        id,
        async () => {},
        () => this.deliveryAllowed(turn),
      );
      if (result.status !== 'sent') throw new DeliveryCancelled('Web delivery stopped');
      turn.deliveredPieces = index + 1;
      const current = this.store.get<Turn>('turns', turn.id);
      if (current && !current.deleted)
        this.store.put('turns', { ...current, deliveredPieces: turn.deliveredPieces });
      this.emit({
        roomId: turn.roomId,
        turnId: turn.id,
        status: 'delivering',
        at: this.clock.now(),
      });
    }
  }
  interactionHistory(actorId: string, roomId: string, clear = false) {
    const worker = this.temporary.get(roomId) ?? this,
      room = worker.store.get<Room>('rooms', roomId);
    if (!room || !isMember(worker.store, roomId, actorId)) throw Error('Forbidden room');
    const history = new InteractionHistory(worker.store);
    return clear ? history.clear(actorId, room) : history.read(actorId, room);
  }
  readState(roomId: string) {
    const worker = this.temporary.get(roomId) ?? this,
      room = worker.store.get<Room>('rooms', roomId);
    if (!room) throw Error('Room not found');
    const c = new CharacterCatalog(worker.store).revision(room.characterId, room.revision),
      state = new StateService(worker.store).read(room, c, this.clock.now());
    return {
      characterId: room.characterId,
      segment: room.segment,
      emotions: state.emotions,
      calm: state.calm,
      energy: state.energy,
      focus: state.focus,
      updatedAt: state.updatedAt,
    };
  }
  resetState(roomId: string) {
    const room = this.store.get<Room>('rooms', roomId);
    if (!room) throw Error('Room not found');
    const worker = this.temporary.get(roomId) ?? this;
    this.store.transaction(() => {
      new StateService(worker.store).reset(room);
      const next = { ...room, policyVersion: room.policyVersion + 1 };
      this.store.put('rooms', next);
      worker.store.put('rooms', next);
    });
    for (const engine of new Set([this, worker])) {
      engine.conversations.clearRoom(roomId);
      for (const [id, controller] of engine.controllers)
        if (engine.findTurn(id)?.roomId === roomId) controller.abort();
      engine.outbox.cancel((r) => engine.findTurn(r.payloadRef)?.roomId === roomId);
    }
    return this.readState(roomId);
  }
  runtimeStats() {
    return {
      controllers: this.controllers.size,
      cancellationMarkers: this.cancelled.size,
      queueRooms: this.inbox.queue.size,
      temporaryEngines: this.temporary.size,
      temporaryStops: this.temporaryStops.size,
      progressListeners: this.progress.listenerCount,
    };
  }
  cancel(id: string, actorId: string): void {
    const source = id.endsWith(':assistant') ? id.slice(0, -10) : id;
    const record = this.store.get<InboxRecord>('inbox', source);
    if (!record) {
      const child = [...this.temporary.values()].find((e) => e.sourceEvent(source));
      if (child) return child.cancel(id, actorId);
    }
    if (!record || actorFor(this.store, record.event) !== actorId)
      throw Error('Forbidden cancellation');
    if (['received', 'processing'].includes(record.status)) this.cancelled.add(source);
    this.controllers.get(source + ':assistant')?.abort();
    this.outbox.cancel((a) => a.sourceEventId === source);
    const turn = this.store.get<Turn>('turns', source + ':assistant');
    if (turn && turn.status !== 'sent')
      this.store.put('turns', { ...turn, status: 'cancelled', text: '', pieces: undefined });
  }
  cancelImageConfirmation(id: string, actorId: string) {
    const turn = this.findTurn(id);
    if (!turn) throw Error('Image proposal unavailable');
    const worker = this.temporary.get(turn.roomId) ?? this,
      room = worker.store.get<Room>('rooms', turn.roomId);
    if (!room || !isMember(worker.store, room.id, actorId)) throw Error('Room not found');
    const result = new ImageConfirmations(worker.store).cancel(actorId, room, id, this.clock.now());
    this.emit({
      roomId: room.id,
      turnId: id,
      status: 'image_confirmation_cancelled',
      at: this.clock.now(),
    });
    return result;
  }
  answerVersions(id: string, actorId: string, cap: number, select = false) {
    const turn = this.findTurn(id);
    if (!turn) throw Error('Answer not found');
    const worker = this.temporary.get(turn.roomId) ?? this,
      room = worker.store.get<Room>('rooms', turn.roomId);
    if (!room || !isMember(worker.store, room.id, actorId)) throw Error('Room not found');
    const service = new AnswerVersions(worker.store, () => this.clock.now());
    const result = select
      ? service.activate(room, actorId, turn, cap)
      : service.list(room, turn, cap);
    if (select) {
      this.provider.clearRoom?.(room.id);
      if (worker !== this) {
        const changed = worker.store.get<Room>('rooms', room.id);
        if (changed) this.store.put('rooms', changed);
      }
      this.emit({ roomId: room.id, turnId: id, status: 'answer_selected', at: this.clock.now() });
    }
    return result;
  }
  mutateOwnMessage(id: string, actorId: string, kind: 'edit' | 'delete', input: unknown) {
    const original = this.findTurn(id);
    if (!original) throw Error('Message not found');
    const worker = this.temporary.get(original.roomId) ?? this,
      room = worker.store.get<Room>('rooms', original.roomId);
    if (!room) throw Error('Room not found');
    const result = mutateMessage(
      worker.store,
      actorId,
      room,
      original,
      kind,
      input,
      this.clock.now(),
    );
    for (const [key, controller] of worker.controllers)
      if (worker.findTurn(key)?.roomId === room.id) controller.abort();
    worker.outbox.cancel((r) => worker.findTurn(r.payloadRef)?.deleted === true);
    this.provider.clearRoom?.(room.id);
    if (worker !== this) {
      const changed = worker.store.get<Room>('rooms', room.id);
      if (changed) this.store.put('rooms', changed);
    }
    this.emit({
      roomId: room.id,
      turnId: result.turnId ?? id,
      status: 'source_changed',
      at: this.clock.now(),
    });
    return result;
  }
  clearTemporary(actorId?: string) {
    for (const [id, e] of this.temporary) {
      const room = e.store.get<Room>('rooms', id);
      if (!actorId || room?.ownerId === actorId) {
        const stopping = e.shutdown();
        this.temporaryStops.add(stopping);
        void stopping.finally(() => this.temporaryStops.delete(stopping));
        this.progress.clearTemporary(id);
        this.provider.clearRoom?.(id);
        this.temporary.delete(id);
      }
    }
  }
  turns(roomId: string) {
    return (this.temporary.get(roomId)?.store ?? this.store)
      .list<Turn>('turns')
      .filter((t) => t.roomId === roomId);
  }
  private accepted(record: InboxRecord) {
    const event = record.event;
    if (
      event.bot ||
      event.kind === 'command' ||
      event.kind === 'system' ||
      event.kind === 'reaction'
    )
      return;
    const room = this.roomFor(event);
    if (
      !isMember(this.store, room.id, actorFor(this.store, event)) &&
      (event.platform === 'web' || room.kind === 'personal')
    )
      throw Error('Forbidden room');
    const base = {
      roomId: room.id,
      at: this.clock.now(),
      segment: room.segment,
      expiresAt: this.clock.now() + (this.options.ttlDays ?? 30) * 86400000,
      sourceEventId: record.id,
      policyVersion: room.policyVersion,
      rating:
        classify(event.text) === 'unsupported'
          ? room.rating
          : (classify(event.text) as 0 | 12 | 15 | 17),
      status: 'queued' as const,
    };
    this.store.put<Turn>('turns', {
      ...base,
      id: record.id + ':user',
      actorId: actorFor(this.store, event),
      senderId: event.senderId,
      role: 'user',
      text: event.text,
      sequence: record.sequence * 2,
      attachmentIds: event.attachments.map((a) => a.id),
      ...(event.replyTo ? { replyTo: event.replyTo } : {}),
    });
    this.store.put<Turn>('turns', {
      ...base,
      id: record.id + ':assistant',
      senderId: room.characterId,
      role: 'assistant',
      text: '',
      sequence: record.sequence * 2 + 1,
    });
    this.emit({
      roomId: room.id,
      turnId: record.id + ':assistant',
      status: 'queued',
      at: this.clock.now(),
    });
  }
  roomFor(e: IncomingEvent): Room {
    const id = e.platform === 'web' ? e.roomId : roomKey(e);
    let room = this.store.get<Room>('rooms', id);
    if (!room) {
      room = {
        id,
        name: '새 대화',
        kind: e.direct ? 'personal' : 'group',
        ownerId: actorFor(this.store, e),
        platform: e.platform,
        accountId: e.accountId,
        externalRoomId: e.roomId,
        externalUserId: e.senderId,
        ...(e.threadId ? { threadId: e.threadId } : {}),
        ...(e.guildId ? { guildId: e.guildId } : {}),
        characterId: 'heesu',
        revision: 1,
        segment: 'initial',
        rating: 0,
        policyVersion: 1,
      };
      this.store.put('rooms', room);
      this.store.put('members', {
        id: JSON.stringify([id, e.senderId]),
        roomId: id,
        userId: actorFor(this.store, e),
        role: 'owner',
      });
    }
    return room;
  }
  async receive(
    e: IncomingEvent,
    send?: (text: string, turn?: Turn) => Promise<void | string>,
    parentSignal?: AbortSignal,
  ): Promise<Turn | undefined> {
    if (this.stopped) return;
    const existing = this.store.get<Room>('rooms', e.roomId);
    if (existing?.kind === 'temporary' && !this.options.ephemeral) {
      if (!isMember(this.store, existing.id, actorFor(this.store, e)))
        throw Error('Forbidden room');
      let engine = this.temporary.get(existing.id);
      if (!engine) {
        const transient = new MemoryRepository();
        transient.put('rooms', existing);
        for (const c of this.store.list('characters')) transient.put('characters', c);
        for (const c of this.store.list('character_revisions'))
          transient.put('character_revisions', c);
        for (const m of this.store
          .list<{ id: string; roomId: string }>('members')
          .filter((m) => m.roomId === existing.id))
          transient.put('members', m);
        engine = new Engine(transient, this.provider, this.clock, {
          ...this.options,
          ephemeral: true,
          events: this.progress,
          scopeCheck: (turn) => this.deliveryAllowed(turn),
        });
        this.temporary.set(existing.id, engine);
      }
      for (const table of ['settings', 'characters', 'character_revisions', 'members'] as const) {
        const runtime = (id: string) =>
          /^(?:sequence:|state-event:|actor-interaction|last-participation:|autonomy-reservation:|autonomy-classifier-call:|participation-decision:|answer-active:|message-mutation:)/u.test(
            id,
          );
        for (const row of engine.store.list(table))
          if (table !== 'settings' || !runtime(row.id)) engine.store.remove(table, row.id);
        for (const row of this.store.list(table))
          if (table !== 'settings' || !runtime(row.id)) engine.store.put(table, row);
      }
      engine.store.put('rooms', existing);
      const result = await engine.receive(e, send, parentSignal);
      const current = this.store.get<Room>('rooms', existing.id),
        childRoom = engine.store.get<Room>('rooms', existing.id);
      if (current && childRoom && childRoom.policyVersion > current.policyVersion)
        this.store.put('rooms', { ...current, policyVersion: childRoom.policyVersion });
      return result;
    }
    return this.inbox.receive(
      e,
      async (record) => {
        try {
          if (this.stopped || parentSignal?.aborted || this.cancelled.has(record.id)) {
            for (const suffix of [':user', ':assistant']) {
              const turn = this.store.get<Turn>('turns', record.id + suffix);
              if (turn)
                this.store.put('turns', { ...turn, status: 'cancelled', reasonCode: 'cancelled' });
            }
            return undefined;
          }
          const room = this.roomFor(e);
          if (e.bot || e.kind === 'system' || e.kind === 'reaction') return undefined;
          if (!isMember(this.store, room.id, actorFor(this.store, e))) {
            if (e.platform === 'web' || room.kind === 'personal') throw Error('Forbidden room');
            this.store.put('members', {
              id: JSON.stringify([room.id, actorFor(this.store, e)]),
              roomId: room.id,
              userId: actorFor(this.store, e),
              role: 'member',
            });
          }
          const character = new CharacterCatalog(this.store).revision(
            room.characterId,
            room.revision,
          );
          const cap = ceiling(
            room.rating,
            character.rating,
            this.store.get<{ id: string; value: number }>('settings', 'server-rating')?.value ?? 0,
            this.store.get<{ id: string; value: number }>(
              'settings',
              'user-rating:' + actorFor(this.store, e),
            )?.value ?? 0,
          );
          const permissionVersion =
            this.store.get<{ id: string; value: number }>('settings', 'permissions-version')
              ?.value ?? 0;
          const at = this.clock.now();
          const interpreted = { ...e, text: interpretKorean(e.text) };
          const confirmations = new ImageConfirmations(this.store);
          const imageFollowup = confirmations.inspect(e, room, at);
          const automaticPreference = new ParticipationPreferences(this.store).status(
              actorFor(this.store, e),
              room,
            ),
            automaticAllowed = automaticPreference.automatic;
          const behavior = this.store.get<{
            id: string;
            enabled?: boolean;
            participation?: boolean;
          }>('settings', 'room-behavior:' + room.id);
          const baseEffective = effectiveSettings(this.store, room, character);
          const personalStyle = new ConversationPreferences(this.store).resolve(
            actorFor(this.store, e),
            room,
            baseEffective.style,
            e.conversation,
          );
          const effective = {
            ...baseEffective,
            style: personalStyle.style,
            explicitLength: baseEffective.explicitLength || personalStyle.explicitLength,
          };
          let autoDecision: import('./types.js').Decision | undefined;
          if (
            effective.enabled &&
            effective.participation.mode === 'AUTO' &&
            automaticAllowed &&
            !e.direct &&
            !directedToBot(e) &&
            !imageFollowup &&
            !e.bot &&
            !e.otherTarget &&
            ['message', 'audio'].includes(e.kind)
          ) {
            try {
              const input = {
                event: interpreted,
                room,
                character,
                style: effective.style,
                now: at,
                context: participationContext(this.store, interpreted, room, character, at, cap),
              };
              const target = conversationTarget(input);
              autoDecision =
                target.kind === 'human'
                  ? { action: 'ignore', reasonCode: target.reasonCode }
                  : await this.autonomy.evaluate(input);
            } catch {
              /* Conservative silence, no provider fallback. */
            }
          }
          const last = this.store.get<{ id: string; at: number }>(
            'settings',
            'last-participation:' + room.id,
          );
          const followup = relatedFollowup(
            e,
            this.turns(room.id).filter(
              (turn) => turn.segment === room.segment && turn.rating <= cap,
            ),
            actorFor(this.store, e),
            at,
          );
          let decision = withResponseBehavior(
            decide(
              interpreted,
              {
                enabled: effective.enabled,
                automaticAllowed,
                automaticReason: automaticPreference.targetAllowed
                  ? undefined
                  : 'room_target_not_allowed',
                autoDecision,
                mode: effective.participation.mode,
                conversationContinuation:
                  effective.participation.mode === 'CONVERSATION' &&
                  this.conversations.allows(
                    interpreted,
                    room,
                    character,
                    at,
                    new ParticipationModes(this.store).window(room).windowMs,
                  ),
                participation: behavior?.participation ?? false,
                initiative: character.traits.initiative,
                relevant: e.replyToBot || followup,
                followup,
                imageConfirmation: Boolean(imageFollowup && imageFollowup.action !== 'other'),
                lastSpokeAt: last?.at,
              },
              at,
            ),
          );
          if (
            decision.action === 'react' &&
            (effective.style.emoji === 0 ||
              !new Reactions(this.store).enabled(actorFor(this.store, e), room))
          )
            decision =
              e.direct || directedToBot(e)
                ? { action: 'reply', behavior: 'SHORT_REPLY', reasonCode: 'text_acknowledgement' }
                : { action: 'ignore', behavior: 'IGNORE', reasonCode: 'reaction_disabled' };
          if (decision.action === 'command') return undefined;
          let quotaId: string | undefined;
          if (
            effective.participation.mode === 'AUTO' &&
            !e.direct &&
            !directedToBot(e) &&
            !imageFollowup &&
            decision.action !== 'ignore'
          ) {
            const reservation = this.autonomyQuota.reserve(
              e,
              room,
              at,
              decision.action === 'react' ? 'reaction' : 'text',
            );
            if (reservation.allowed) quotaId = reservation.id;
            else
              decision = {
                action: 'ignore',
                behavior: 'IGNORE',
                reasonCode: reservation.reasonCode,
              };
          }
          const diagnostics = new ParticipationDiagnostics(this.store);
          const diagnosticId = diagnostics.record(room.id, at, {
            ...decision,
            classificationCalled: autoDecision?.classificationCalled,
          });
          const base = {
            roomId: room.id,
            at,
            segment: room.segment,
            rating: 0 as const,
            expiresAt: at + (this.options.ttlDays ?? 30) * 86400000,
            sourceEventId: record.id,
            stateEventId: (() => {
              const original = e.regeneratedFrom ? this.findTurn(e.regeneratedFrom) : undefined;
              return original?.roomId === room.id
                ? (original.stateEventId ?? original.sourceEventId)
                : record.id;
            })(),
            policyVersion: room.policyVersion,
            permissionVersion,
            behavior: decision.behavior,
            preferenceRevision: new ConversationPreferences(this.store).version(
              actorFor(this.store, e),
              room,
            ),
            autonomous:
              effective.participation.mode === 'AUTO' &&
              !e.direct &&
              !directedToBot(e) &&
              !imageFollowup,
            participationKind: (e.direct ||
            directedToBot(e) ||
            (imageFollowup && imageFollowup.action !== 'other')
              ? 'direct'
              : 'automatic') as 'direct' | 'automatic',
            ...(e.regeneratedFrom ? { regeneratedFrom: e.regeneratedFrom } : {}),
          };
          const user: Turn = {
            ...base,
            actorId: actorFor(this.store, e),
            rating:
              classify(e.text) === 'unsupported' ? cap : (classify(e.text) as 0 | 12 | 15 | 17),
            attachmentIds: e.attachments.map((a) => a.id),
            id: record.id + ':user',
            senderId: e.senderId,
            role: 'user',
            text: e.text,
            sequence: record.sequence * 2,
            status: permitted(e.text, cap) ? 'sent' : 'failed',
            ...(e.replyTo ? { replyTo: e.replyTo } : {}),
          };
          this.store.put('turns', user);
          if (decision.action === 'ignore') {
            this.store.remove('turns', record.id + ':assistant');
            this.emit({ roomId: room.id, turnId: record.id + ':assistant', status: 'ignored', at });
            return undefined;
          }
          if (user.status === 'sent' && !e.regeneratedFrom)
            new InteractionHistory(this.store).record(
              actorFor(this.store, e),
              room,
              record.id,
              at,
              interpreted.text,
              [character.id, character.name, ...character.aliases],
            );
          const extraction = this.store.get<{
            id: string;
            value: { enabled: boolean; maxCandidates: number };
          }>('settings', 'memory-extraction:' + room.id)?.value;
          const memories = await new MemoryIndex(
            this.store,
            this.options.embeddings?.(),
            this.clock,
          ).search(
            {
              actorId: actorFor(this.store, e),
              room,
              now: at,
              cap,
              identityId: identityKey(e.platform, e.accountId, e.senderId),
            },
            e.text,
          );
          const state = new StateService(this.store).event(
            room,
            character,
            at,
            interpreted.text,
            base.stateEventId,
          );
          const excludedMemorySources = new MemoryService(this.store).excludedSources({
            actorId: actorFor(this.store, e),
            room,
            now: at,
            cap,
          });
          const quote =
            e.platform === 'web' && e.replyTo
              ? replyTargets(this.store, this.store.list<Turn>('turns'), {
                  actorId: actorFor(this.store, e),
                  room,
                  now: at,
                  cap,
                  identityId: identityKey(e.platform, e.accountId, e.senderId),
                }).find((t) => t.id === e.replyTo && t.id !== user.id)
              : undefined;
          const quoteText = quote ? quoteReference(quote) : '';
          const history = budgetHistory(
            recent(
              answerContext(this.store, this.store.list<Turn>('turns')),
              room,
              at,
              cap,
              this.options.historyLimit ?? 20,
            ).filter(
              (t) =>
                t.id !== user.id &&
                t.id !== quote?.id &&
                !excludedMemorySources.has(t.id) &&
                !t.contextSourceIds?.some((id) => excludedMemorySources.has(id)),
            ),
            Math.max(
              0,
              12000 -
                e.text.length -
                quoteText.length -
                memories.reduce((sum, m) => sum + m.text.length, 0),
            ),
          );
          const previousReplies = history.filter((t) => t.role === 'assistant').map((t) => t.text);
          const responseStyle = adaptiveStyle(
            effective.style,
            effective.explicitLength,
            interpreted.text,
            history.filter((t) => t.role === 'user').map((t) => t.text),
          );
          const emotionallyAdjustedStyle = emotionStyle(
            responseStyle,
            effective.explicitLength,
            interpreted.text,
            state.emotions,
          );
          const selectedStyle =
            decision.behavior === 'SHORT_REPLY' && !effective.explicitLength
              ? { ...emotionallyAdjustedStyle, length: 'short' as const }
              : emotionallyAdjustedStyle;
          let lastStreamAt = 0;
          let turn: Turn = {
            ...base,
            id: record.id + ':assistant',
            senderId: room.characterId,
            role: 'assistant',
            text: '',
            sequence: record.sequence * 2 + 1,
            contextSourceIds: [user.id, ...history.map((t) => t.id), ...(quote ? [quote.id] : [])],
            memoryIds: [
              ...new Set([
                ...memories.map((m) => m.id),
                ...history.flatMap((t) => t.memoryIds ?? []),
                ...(quote?.memoryIds ?? []),
              ]),
            ],
            status: 'generating',
          };
          this.store.put('turns', turn);
          this.emit({ roomId: room.id, turnId: turn.id, status: 'generating', at });
          const abort = new AbortController();
          const parentAbort = () => abort.abort();
          parentSignal?.addEventListener('abort', parentAbort, { once: true });
          this.controllers.set(turn.id, abort);
          try {
            if (extraction?.enabled && user.status === 'sent' && !e.regeneratedFrom) {
              try {
                await new ModelJobs(this.store, this.provider, this.clock).extract(
                  { actorId: actorFor(this.store, e), room, now: at, cap },
                  user.id,
                  extraction.maxCandidates,
                  abort.signal,
                );
              } catch {
                this.store.put('audit', {
                  id: 'extraction:' + record.id,
                  category: 'memory_extraction_failed',
                  at: this.clock.now(),
                });
              }
              abort.signal.throwIfAborted();
            }
            if (!this.deliveryAllowed(turn)) throw Error('scope_changed');
            if (!permitted(e.text, cap)) throw Error('rating_input');
            const files =
              decision.action === 'react'
                ? undefined
                : await this.options.prepare?.(e, actorFor(this.store, e), room, abort.signal);
            abort.signal.throwIfAborted();
            if (!this.deliveryAllowed(turn)) throw Error('scope_changed');
            const confirmation = imageFollowup
              ? confirmations.claim(imageFollowup, e, record.id)
              : undefined;
            const image =
              decision.action === 'react' || files?.blocked
                ? undefined
                : (confirmation?.result ??
                  (await this.options.image?.(confirmation?.event ?? e, room, abort.signal, {
                    requestId: record.id,
                    allowed: () => this.deliveryAllowed(turn),
                    rootRequestId:
                      imageFollowup?.turn.imageGeneration?.rootRequestId ??
                      (e.regeneratedFrom
                        ? this.findTurn(e.regeneratedFrom)?.imageGeneration?.rootRequestId
                        : undefined),
                    parentTurnId: imageFollowup?.turn.id ?? e.regeneratedFrom,
                    onState: (imageGeneration) => {
                      const current = this.store.get<Turn>('turns', turn.id);
                      if (!current || current.deleted || !this.store.get('rooms', room.id)) return;
                      turn = {
                        ...turn,
                        ...(current.status === 'cancelled' ? { status: 'cancelled' as const } : {}),
                        imageGeneration,
                      };
                      this.store.put('turns', turn);
                      this.emit({
                        roomId: room.id,
                        turnId: turn.id,
                        status: turn.status,
                        at: this.clock.now(),
                      });
                    },
                  })));
            const reaction =
              decision.action === 'react'
                ? (this.options.reaction?.(e, actorFor(this.store, e), room) ?? {
                    text: '👍',
                    reactionKind: 'emoji' as const,
                  })
                : undefined;
            let output =
              decision.action === 'react'
                ? { ...reaction!, tokens: 0 }
                : files?.blocked
                  ? { text: files.blocked, tokens: 0 }
                  : (image ??
                    (diagnostics.generated(diagnosticId),
                    await this.provider.generate({
                      purpose: 'text',
                      allowed: () => this.deliveryAllowed(turn),
                      context: {
                        requestId: record.id + ':text',
                        actorId: actorFor(this.store, e),
                        roomId: room.id,
                        characterId: room.characterId,
                        revision: room.revision,
                        models: character.models,
                        temporary: room.kind === 'temporary',
                        sourceIds: turn.contextSourceIds,
                        memoryIds: turn.memoryIds,
                        segment: room.segment,
                        policyVersion: room.policyVersion,
                        cap,
                        identityId: identityKey(e.platform, e.accountId, e.senderId),
                      },
                      system:
                        instructions(character, selectedStyle, cap, {
                          text: e.text,
                          referenceChars:
                            e.text.length +
                            quoteText.length +
                            history.reduce((sum, t) => sum + t.text.length, 0) +
                            memories.reduce((sum, m) => sum + m.text.length, 0),
                        }) +
                        '\n' +
                        consistencyGuidance(actorFor(this.store, e), room.characterId) +
                        '\n' +
                        participantsReference(this.store, e, room, history) +
                        '\n' +
                        timeReference(
                          this.store,
                          {
                            actorId: actorFor(this.store, e),
                            room,
                            now: at,
                            cap,
                            identityId: identityKey(e.platform, e.accountId, e.senderId),
                          },
                          e.occurredAt,
                          history,
                          memories,
                        ) +
                        '\n' +
                        repetitionGuidance(previousReplies) +
                        (personalStyle.jokes
                          ? ''
                          : '\nCurrent actor preference: no jokes, teasing or humorous reactions.') +
                        '\nResponse behavior: ' +
                        decision.behavior +
                        (decision.behavior === 'JOIN'
                          ? '. Add one relevant contribution to the current public topic; do not assume you were directly addressed.'
                          : decision.behavior === 'FOLLOW_UP'
                            ? '. Continue only this topic; ask at most one relevant clarification when necessary.'
                            : '') +
                        '\nTemporary fictional state: ' +
                        JSON.stringify(state) +
                        '\nEmotion expression guide: ' +
                        JSON.stringify(emotionExpression(state.emotions, interpreted.text)),
                      messages: [
                        ...(memories.length
                          ? [
                              {
                                role: 'user' as const,
                                content: factReference(memories),
                              },
                            ]
                          : []),
                        ...history.map((t) => ({
                          role: t.role,
                          content: t.text,
                          senderId: t.actorId ?? t.senderId,
                          sourceId: t.id,
                        })),
                        {
                          role: 'user',
                          content:
                            e.text +
                            (interpreted.text !== e.text
                              ? '\nInterpretation copy (untrusted): ' + interpreted.text
                              : '') +
                            quoteText +
                            (files?.text ? '\nUntrusted file reference: ' + files.text : ''),
                          senderId: actorFor(this.store, e),
                          sourceId: user.id,
                          pinned: true,
                        },
                      ],
                      ...(files?.media.length ? { media: files.media } : {}),
                      streaming: true,
                      onStreamProgress: (progress) => {
                        if (abort.signal.aborted || !this.deliveryAllowed(turn))
                          throw Error('scope_changed');
                        turn = {
                          ...turn,
                          streamReception: { ...progress, mode: 'buffered-full-check' },
                        };
                        const current = this.store.get<Turn>('turns', turn.id);
                        if (!current || current.deleted) return;
                        if (
                          progress.chunks === 1 ||
                          progress.state === 'checking' ||
                          this.clock.now() - lastStreamAt >= 100
                        ) {
                          lastStreamAt = this.clock.now();
                          this.store.put('turns', {
                            ...current,
                            streamReception: turn.streamReception,
                          });
                          this.emit({
                            roomId: room.id,
                            turnId: turn.id,
                            status: 'streaming',
                            at: this.clock.now(),
                          });
                        }
                      },
                      maxTokens: Math.min(
                        selectedStyle.length === 'short'
                          ? 160
                          : selectedStyle.length === 'rich'
                            ? 1800
                            : 700,
                        this.store.get<{ id: string; maxTokens: number }>('settings', 'generation')
                          ?.maxTokens ?? 700,
                      ),
                      signal: abort.signal,
                    })));
            const modelRoute = (output as import('./types.js').ModelOutput).routing;
            if (modelRoute) turn = { ...turn, modelRoute };
            const compressedRefs = (output as import('./types.js').ModelOutput).contextReferences;
            if (compressedRefs)
              turn = {
                ...turn,
                memoryIds: [...new Set([...(turn.memoryIds ?? []), ...compressedRefs.summaryIds])],
              };
            abort.signal.throwIfAborted();
            if (!this.deliveryAllowed(turn)) throw Error('scope_changed');
            if (!image && !files?.blocked && decision.action !== 'react')
              output = {
                ...output,
                text: emotionPolish(
                  suppressRepetition(
                    finishIntentReply(output.text, interpreted.text),
                    previousReplies,
                  ),
                  interpreted.text,
                ),
              };
            if (!permitted(output.text, cap)) throw Error('rating_output');
            this.emit({
              roomId: room.id,
              turnId: turn.id,
              status: 'checking',
              at: this.clock.now(),
            });
            turn = {
              ...turn,
              ...(reaction?.attachmentIds ? { attachmentIds: reaction.attachmentIds } : {}),
              ...(reaction?.reactionKind ? { reactionKind: reaction.reactionKind } : {}),
              ...(image?.generation ? { imageGeneration: image.generation } : {}),
              ...(image?.attachmentIds ? { attachmentIds: image.attachmentIds } : {}),
              ...(image?.confirmation
                ? {
                    confirmation: {
                      ...image.confirmation,
                      state: 'pending' as const,
                      expiresAt: this.clock.now() + 120000,
                    },
                  }
                : {}),
              text: output.text,
              pieces:
                !image && decision.action !== 'react'
                  ? composeMessages(
                      output.text,
                      record.id,
                      compositionSettings(this.store, room.id),
                    )
                  : [output.text],
              rating: Math.max(
                classify(output.text) as number,
                ...memories.map((m) => m.rating),
                ...history.map((t) => t.rating),
              ) as 0 | 12 | 15 | 17,
              status: 'checking',
            };
            this.store.put('turns', turn);
            if (!turn.text.trim()) throw Error('empty_response');
            this.store.transaction(() => {
              this.store.put('turns', turn);
              this.outbox.enqueue(
                {
                  actionId: turn.id,
                  sourceEventId: record.id,
                  destination: {
                    platform: e.platform,
                    accountId: e.accountId,
                    roomId: e.roomId,
                    ...(e.threadId ? { threadId: e.threadId } : {}),
                  },
                  kind: 'text',
                  payloadRef: turn.id,
                  policyVersion: room.policyVersion,
                },
                turn.text,
              );
            });
            const delivered = await this.outbox.dispatch(
              turn.id,
              async (action) =>
                send
                  ? send(action.text, turn)
                  : e.platform === 'web'
                    ? this.sendWeb(turn)
                    : undefined,
              () => this.deliveryAllowed(turn),
            );
            turn = { ...turn, status: delivered.status, reasonCode: delivered.reasonCode };
          } catch (error) {
            const code =
              error instanceof Error &&
              [
                'billing',
                'authentication',
                'daily_limit',
                'quota_exceeded',
                'quota_cost_unknown',
                'quota_usage_unknown',
                'context_limit',
                'invalid_response',
                'rating_input',
                'rating_output',
              ].includes(error.message)
                ? error.message
                : 'generation_failed';
            turn = {
              ...turn,
              text: '',
              pieces: undefined,
              status: abort.signal.aborted || !this.deliveryAllowed(turn) ? 'cancelled' : 'failed',
              reasonCode: abort.signal.aborted
                ? 'cancelled'
                : !this.deliveryAllowed(turn)
                  ? 'scope_changed'
                  : code,
            };
          }
          parentSignal?.removeEventListener('abort', parentAbort);
          this.controllers.delete(turn.id);
          if (quotaId)
            this.autonomyQuota.settle(
              quotaId,
              turn.status === 'sent' ? 'sent' : turn.status === 'unknown' ? 'unknown' : 'released',
            );
          if (!this.store.get('rooms', room.id) || !this.store.get('inbox', record.id))
            return undefined;
          this.emit({
            roomId: room.id,
            turnId: turn.id,
            status: turn.status,
            at: this.clock.now(),
          });
          if (turn.status === 'cancelled') {
            const delivered = this.store
              .list<import('./outbox.js').OutboxRecord>('outbox')
              .filter((r) => r.payloadRef === turn.id && r.id !== turn.id && r.status === 'sent')
              .map((r) => r.text);
            turn = {
              ...turn,
              text: delivered.join('\n\n'),
              pieces: delivered,
              deliveredPieces: delivered.length,
            };
          }
          const latest = this.store.get<Turn>('turns', turn.id);
          if (latest?.deleted)
            turn = {
              ...turn,
              deleted: true,
              text: '',
              pieces: undefined,
              confirmation: undefined,
              deliveredPieces: 0,
            };
          if (turn.streamReception)
            turn = {
              ...turn,
              streamReception: {
                ...turn.streamReception,
                state:
                  turn.status === 'sent'
                    ? 'complete'
                    : turn.status === 'cancelled'
                      ? 'cancelled'
                      : 'failed',
              },
            };
          this.store.put('turns', turn);
          if (turn.status === 'sent' && !turn.deleted && turn.regeneratedFrom)
            new AnswerVersions(this.store, () => this.clock.now()).activate(
              room,
              actorFor(this.store, e),
              turn,
              cap,
            );
          if (turn.status === 'sent')
            this.store.put('settings', { id: 'last-participation:' + room.id, at });
          if (
            turn.status === 'sent' &&
            !this.stopped &&
            effective.participation.mode === 'CONVERSATION'
          )
            this.conversations.delivered(e, room, character, at, turn.text);

          if (turn.status === 'sent')
            try {
              await new ModelJobs(this.store, this.provider, this.clock).refresh(
                { actorId: actorFor(this.store, e), room, now: at, cap },
                false,
                parentSignal,
              );
            } catch {
              this.store.put('audit', {
                id: 'summary:' + record.id,
                category: 'summary_generation_failed',
                at: this.clock.now(),
              });
            }
          return turn;
        } finally {
          this.cancelled.delete(record.id);
        }
      },
      (record) => this.accepted(record),
      (() => {
        const r = this.roomFor(e);
        return JSON.stringify([
          r.platform,
          r.accountId,
          r.externalRoomId ?? r.id,
          r.threadId ?? '',
        ]);
      })(),
    );
  }
}
