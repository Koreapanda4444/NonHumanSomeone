import { randomUUID } from 'node:crypto';
import type { Engine } from './engine.js';
import type { SpeechService } from './speech.js';
import { incomingSchema, type IncomingEvent } from './types.js';
import type { Room } from './ports.js';
import { actorFor } from './scopes.js';
import { RoomQueue } from './inbox.js';
import { DeliveryCancelled } from './outbox.js';
export interface VoiceHandle {
  stop(): void | Promise<void>;
  pause(): void;
  stopPlayback?(): void;
  play(wav: Uint8Array, signal: AbortSignal): Promise<void>;
}
export interface VoiceJoin {
  guildId: string;
  channelId: string;
  canCapture: (speaker: string) => boolean;
  onAudio: (speaker: string, wav: Uint8Array) => void;
  onSpeaking?: (speaker: string) => ((wav?: Uint8Array) => void) | undefined;
  onDisconnect?: () => void;
}
interface VoiceSession {
  guildId: string;
  channelId: string;
  accountId: string;
  participants: Set<string>;
  consents: Set<string>;
  state: 'awaiting-consent' | 'starting' | 'active' | 'paused' | 'stopped';
  epoch: number;
  abort: AbortController;
  handle?: VoiceHandle;
  workAbort?: AbortController;
  responding?: boolean;
  captures: Set<(bytes?: Uint8Array) => void>;
}
export class VoiceRooms {
  private sessions = new Map<string, VoiceSession>();
  private queue = new RoomQueue();
  private stops = new Map<string, Promise<void>>();
  private lifecycleEpoch = 0;
  constructor(
    readonly engine: Engine,
    readonly speech: SpeechService,
    private join: (options: VoiceJoin) => Promise<VoiceHandle>,
    private announce: (guildId: string, text: string) => Promise<void> = async () => {},
    private prepareRoom?: (event: IncomingEvent) => Room,
  ) {}
  snapshot(guildId: string) {
    const s = this.sessions.get(guildId);
    return s
      ? {
          channelId: s.channelId,
          state: s.state,
          participants: s.participants.size,
          consented: s.consents.size,
        }
      : undefined;
  }
  async start(guildId: string, channelId: string, accountId: string, participants: string[]) {
    if (!this.speech.status().input || !this.speech.status().output)
      throw Error('Speech providers are not configured');
    const lifecycle = this.lifecycleEpoch;
    await this.stop(guildId);
    if (lifecycle !== this.lifecycleEpoch) throw Error('Voice startup cancelled');
    if (!participants.length) throw Error('Participants required');
    this.sessions.set(guildId, {
      guildId,
      channelId,
      accountId,
      participants: new Set(participants),
      consents: new Set(),
      state: 'awaiting-consent',
      epoch: 0,
      abort: new AbortController(),
      captures: new Set(),
    });
    await this.announce(
      guildId,
      'AI 음성 대화 동의 대기 중. 참여자 모두 !voice consent 후에만 듣기 시작해. 원음은 저장하지 않아.',
    );
  }
  async consent(guildId: string, channelId: string, speaker: string) {
    const s = this.sessions.get(guildId);
    if (!s || s.channelId !== channelId || !s.participants.has(speaker))
      throw Error('Join the designated voice channel first');
    s.consents.add(speaker);
    if (
      ![...s.participants].every((p) => s.consents.has(p)) ||
      s.state === 'active' ||
      s.state === 'starting'
    )
      return;
    const epoch = ++s.epoch;
    s.state = 'starting';
    s.abort.abort();
    s.abort = new AbortController();
    const previous = s.handle;
    s.handle = undefined;
    await previous?.stop();
    let handle: VoiceHandle;
    try {
      handle = await this.join({
        guildId,
        channelId,
        canCapture: (user) => this.allowed(s, epoch, user),
        onSpeaking: (user) => this.capture(guildId, user),
        onDisconnect: () => {
          if (this.sessions.get(guildId) === s && s.epoch === epoch) this.disconnected(guildId);
        },
        onAudio: (user, wav) => {
          void this.listen(guildId, user, wav).catch(() => {});
        },
      });
    } catch (error) {
      if (this.sessions.get(guildId) === s && s.epoch === epoch) {
        this.pause(s);
        s.state = 'paused';
      }
      throw error;
    }
    if (this.sessions.get(guildId) !== s || s.epoch !== epoch || s.state !== 'starting') {
      await handle.stop();
      return;
    }
    s.handle = handle;
    s.state = 'active';
    await this.announce(
      guildId,
      'AI 음성 대화가 활성화됐어. !voice stop으로 언제든 중지할 수 있어.',
    );
  }
  private allowed(s: VoiceSession, epoch: number, speaker: string) {
    return (
      this.sessions.get(s.guildId) === s &&
      s.state === 'active' &&
      s.epoch === epoch &&
      s.participants.has(speaker) &&
      [...s.participants].every((p) => s.consents.has(p)) &&
      !s.abort.signal.aborted
    );
  }
  members(guildId: string, participants: string[]) {
    const s = this.sessions.get(guildId);
    if (!s) return;
    const changed =
      participants.length !== s.participants.size ||
      participants.some((p) => !s.participants.has(p));
    if (!changed) return;
    this.pause(s);
    s.participants = new Set(participants);
    s.consents = new Set([...s.consents].filter((p) => s.participants.has(p)));
    s.state = 'paused';
    void this.announce(
      guildId,
      '음성 참여자가 바뀌어 듣기와 재생을 멈췄어. 참여자가 다시 !voice consent로 확인해줘.',
    ).catch(() => {});
  }
  private pause(s: VoiceSession) {
    s.epoch++;
    s.abort.abort();
    s.workAbort?.abort();
    s.handle?.pause();
    for (const finish of s.captures) finish();
    s.state = 'paused';
  }
  withdraw(guildId: string, channelId: string, speaker: string) {
    const s = this.sessions.get(guildId);
    if (!s || s.channelId !== channelId || !s.participants.has(speaker))
      throw Error('Voice participant required');
    s.consents.delete(speaker);
    this.pause(s);
  }
  disconnected(guildId: string) {
    const s = this.sessions.get(guildId);
    if (!s) return;
    this.pause(s);
    s.consents.clear();
    void this.announce(
      guildId,
      '음성 연결이 끊겨 듣기와 재생을 중지했어. 현재 참여자 모두 다시 동의해야 재연결해.',
    ).catch(() => {});
  }
  interrupt(guildId: string, speaker: string) {
    const s = this.sessions.get(guildId);
    if (!s || !this.allowed(s, s.epoch, speaker) || !s.responding) return;
    s.workAbort?.abort();
    if (s.handle?.stopPlayback) s.handle.stopPlayback();
    else s.handle?.pause();
  }
  private capture(guildId: string, speaker: string) {
    const s = this.sessions.get(guildId);
    if (!s || !this.allowed(s, s.epoch, speaker) || s.captures.size >= 16) return;
    this.interrupt(guildId, speaker);
    const epoch = s.epoch,
      at = this.engine.clock.now();
    let resolve!: (bytes?: Uint8Array) => void,
      finished = false;
    const audio = new Promise<Uint8Array | undefined>((r) => {
      resolve = r;
    });
    const finish = (bytes?: Uint8Array) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(bytes);
    };
    const timer = setTimeout(() => finish(), 61000);
    timer.unref?.();
    s.captures.add(finish);
    // Reserve the queue when speaking starts, rather than when decoding happens to finish.
    void this.queue
      .run(guildId, async () => {
        try {
          const bytes = await audio;
          if (bytes) await this.process(s, epoch, speaker, bytes, at);
        } finally {
          clearTimeout(timer);
          s.captures.delete(finish);
        }
      })
      .catch(() => {});
    return finish;
  }
  async listen(guildId: string, speaker: string, bytes: Uint8Array) {
    const s = this.sessions.get(guildId);
    if (!s) return;
    const epoch = s.epoch,
      at = this.engine.clock.now();
    if (!this.allowed(s, epoch, speaker)) return;
    return this.queue.run(guildId, () => this.process(s, epoch, speaker, bytes, at));
  }
  private async process(
    s: VoiceSession,
    epoch: number,
    speaker: string,
    bytes: Uint8Array,
    at: number,
  ) {
    if (!this.allowed(s, epoch, speaker)) return;
    const guildId = s.guildId,
      operation = new AbortController();
    s.workAbort = operation;
    const signal = AbortSignal.any([s.abort.signal, operation.signal]);
    try {
      const event = incomingSchema.parse({
        platform: 'discord',
        accountId: s.accountId,
        guildId,
        eventId: 'voice:' + randomUUID(),
        roomId: guildId + ':voice:' + s.channelId,
        senderId: speaker,
        occurredAt: at,
        text: '',
        direct: false,
        mentioned: true,
        kind: 'audio',
      });
      const room = this.prepareRoom?.(event) ?? this.engine.roomFor(event),
        actor = actorFor(this.engine.store, event);
      this.engine.store.put('members', {
        id: room.id + ':' + actor,
        roomId: room.id,
        userId: actor,
        role: room.ownerId === actor ? 'owner' : 'member',
      });
      const result = await this.speech.transcribe(actor, room, bytes, 'audio/wav', signal);
      if (!this.allowed(s, epoch, speaker) || signal.aborted) return;
      s.responding = true;
      event.text = result.text;
      event.kind = 'message';
      return await this.engine.receive(
        event,
        async (text, turn) => {
          if (!turn || !this.allowed(s, epoch, speaker) || signal.aborted)
            throw new DeliveryCancelled('Voice consent revoked');
          let audio: Uint8Array;
          try {
            audio = await this.speech.synthesize(actor, room, text, signal);
          } catch (error) {
            if (
              error instanceof Error &&
              error.message === 'unsupported_character_voice' &&
              this.allowed(s, epoch, speaker) &&
              !signal.aborted &&
              this.engine.deliveryAllowed(turn)
            ) {
              await this.announce(guildId, text);
              return 'voice-text:' + event.eventId;
            }
            throw error;
          }
          if (
            !this.allowed(s, epoch, speaker) ||
            signal.aborted ||
            !this.engine.deliveryAllowed(turn)
          )
            throw new DeliveryCancelled('Voice consent revoked');
          await s.handle!.play(audio, signal);
          return 'voice:' + event.eventId;
        },
        signal,
      );
    } finally {
      if (s.workAbort === operation) {
        s.workAbort = undefined;
        s.responding = false;
      }
    }
  }
  async stop(guildId: string) {
    const pending = this.stops.get(guildId);
    if (pending) return pending;
    const s = this.sessions.get(guildId);
    if (!s) return;
    this.pause(s);
    s.state = 'stopped';
    this.sessions.delete(guildId);
    const work = Promise.resolve()
      .then(() => s.handle?.stop())
      .then(() => {})
      .finally(() => {
        if (this.stops.get(guildId) === work) this.stops.delete(guildId);
      });
    this.stops.set(guildId, work);
    return work;
  }
  async stopAll() {
    this.lifecycleEpoch++;
    for (const id of [...this.sessions.keys()]) await this.stop(id);
    await Promise.allSettled(this.stops.values());
    await this.queue.drain();
  }
}
