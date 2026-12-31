import { randomUUID } from 'node:crypto';
import type { Engine } from './engine.js';
import type { SpeechService } from './speech.js';
import { incomingSchema } from './types.js';
import { actorFor } from './scopes.js';
import { RoomQueue } from './inbox.js';
import { DeliveryCancelled } from './outbox.js';
export interface VoiceHandle {
  stop(): void | Promise<void>;
  pause(): void;
  play(wav: Uint8Array, signal: AbortSignal): Promise<void>;
}
export interface VoiceJoin {
  guildId: string;
  channelId: string;
  canCapture: (speaker: string) => boolean;
  onAudio: (speaker: string, wav: Uint8Array) => void;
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
}
export class VoiceRooms {
  private sessions = new Map<string, VoiceSession>();
  private queue = new RoomQueue();
  constructor(
    readonly engine: Engine,
    readonly speech: SpeechService,
    private join: (options: VoiceJoin) => Promise<VoiceHandle>,
    private announce: (guildId: string, text: string) => Promise<void> = async () => {},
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
    await this.stop(guildId);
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
    await s.handle?.stop();
    const handle = await this.join({
      guildId,
      channelId,
      canCapture: (user) => this.allowed(s, epoch, user),
      onAudio: (user, wav) => {
        void this.listen(guildId, user, wav).catch(() => {});
      },
    });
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
    s.epoch++;
    s.abort.abort();
    s.handle?.pause();
    s.participants = new Set(participants);
    s.consents = new Set([...s.consents].filter((p) => s.participants.has(p)));
    s.state = 'paused';
    void this.announce(
      guildId,
      '음성 참여자가 바뀌어 듣기와 재생을 멈췄어. 참여자가 다시 !voice consent로 확인해줘.',
    );
  }
  async listen(guildId: string, speaker: string, bytes: Uint8Array) {
    const s = this.sessions.get(guildId);
    if (!s) return;
    const epoch = s.epoch;
    if (!this.allowed(s, epoch, speaker)) return;
    return this.queue.run(guildId, async () => {
      if (!this.allowed(s, epoch, speaker)) return;
      const event = incomingSchema.parse({
        platform: 'discord',
        accountId: s.accountId,
        guildId,
        eventId: 'voice:' + randomUUID(),
        roomId: guildId + ':voice:' + s.channelId,
        senderId: speaker,
        occurredAt: this.engine.clock.now(),
        text: '',
        direct: false,
        mentioned: true,
        kind: 'audio',
      });
      const room = this.engine.roomFor(event),
        actor = actorFor(this.engine.store, event);
      this.engine.store.put('members', {
        id: room.id + ':' + actor,
        roomId: room.id,
        userId: actor,
        role: room.ownerId === actor ? 'owner' : 'member',
      });
      const result = await this.speech.transcribe(actor, room, bytes, 'audio/wav', s.abort.signal);
      if (!this.allowed(s, epoch, speaker)) return;
      event.text = result.text;
      event.kind = 'message';
      return this.engine.receive(
        event,
        async (text, turn) => {
          if (!turn || !this.allowed(s, epoch, speaker))
            throw new DeliveryCancelled('Voice consent revoked');
          let audio: Uint8Array;
          try {
            audio = await this.speech.synthesize(actor, room, text, s.abort.signal);
          } catch (error) {
            if (
              error instanceof Error &&
              error.message === 'unsupported_character_voice' &&
              this.allowed(s, epoch, speaker) &&
              this.engine.deliveryAllowed(turn)
            ) {
              await this.announce(guildId, text);
              return 'voice-text:' + event.eventId;
            }
            throw error;
          }
          if (!this.allowed(s, epoch, speaker) || !this.engine.deliveryAllowed(turn))
            throw new DeliveryCancelled('Voice consent revoked');
          await s.handle!.play(audio, s.abort.signal);
          return 'voice:' + event.eventId;
        },
        s.abort.signal,
      );
    });
  }
  async stop(guildId: string) {
    const s = this.sessions.get(guildId);
    if (!s) return;
    s.state = 'stopped';
    s.epoch++;
    s.abort.abort();
    s.handle?.pause();
    await s.handle?.stop();
    this.sessions.delete(guildId);
  }
  async stopAll() {
    for (const id of this.sessions.keys()) await this.stop(id);
    await this.queue.drain();
  }
}
