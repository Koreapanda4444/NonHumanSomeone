import { UsageLedger, type UsageRecord } from './usage.js';
import { CharacterCatalog } from './characters.js';
import { randomUUID } from 'node:crypto';
import type { Repository, Room } from './ports.js';
import { isMember } from './scopes.js';
export interface AudioDecoder {
  ready: boolean;
  decode(
    bytes: Uint8Array,
    mime: string,
    signal?: AbortSignal,
  ): Promise<{ wav: Uint8Array; seconds: number }>;
}
export interface SpeechToText {
  name: string;
  modelId?: string;
  transcribe(wav: Uint8Array, signal?: AbortSignal): Promise<string>;
}
export interface TextToSpeech {
  name: string;
  modelId?: string;
  voices?: readonly string[];
  synthesize(text: string, signal?: AbortSignal, voice?: string): Promise<Uint8Array>;
}
export class SpeechService {
  constructor(
    readonly store: Repository,
    readonly decoder: AudioDecoder,
    readonly stt?: SpeechToText,
    readonly tts?: TextToSpeech,
    private now = () => Date.now(),
    private dailySeconds = 600,
  ) {}
  status() {
    const enabled =
      this.store.get<{ id: string; value: boolean }>('settings', 'voice-enabled')?.value ?? false;
    return {
      input: enabled && this.decoder.ready && Boolean(this.stt),
      output: enabled && this.decoder.ready && Boolean(this.tts),
      maxSeconds: 60,
      rawAudioRetained: false,
      generatedVoice: true,
      voices: this.tts?.voices ?? [],
    };
  }
  private reserve(
    actorId: string,
    room: Room,
    kind: 'stt' | 'tts',
    seconds: number,
    context?: import('./types.js').ModelContext,
  ) {
    if (!isMember(this.store, room.id, actorId)) throw Error('Forbidden voice destination');
    const at = this.now(),
      day = new Date(at).setUTCHours(0, 0, 0, 0),
      id = 'speech:' + randomUUID();
    this.store.transaction(() => {
      const used = this.store
        .list<{ id: string; kind: string; at: number; seconds?: number }>('usage')
        .filter((u) => u.kind === 'speech' && u.at >= day)
        .reduce((sum, u) => sum + (u.seconds ?? 0), 0);
      if (used + seconds > this.dailySeconds) throw Error('Daily speech limit reached');
      new UsageLedger(this.store, this.now).reserve(
        {
          id,
          provider: (kind === 'stt' ? this.stt?.name : this.tts?.name) + ':' + kind,
          providerId: kind === 'stt' ? this.stt?.name : this.tts?.name,
          model: kind === 'stt' ? this.stt?.modelId : this.tts?.modelId,
          task: kind,
          kind: 'speech',
          seconds,
          reservation: { audioSeconds: seconds },
          context: {
            actorId,
            roomId: room.id,
            characterId: room.characterId,
            requestId: context?.requestId ?? id,
            temporary: room.kind === 'temporary',
          },
        },
        kind === 'stt' ? { audioSeconds: seconds, source: 'measured' } : {},
      );
    });
    return id;
  }
  private finish(id: string, seconds: number, success: boolean, cancelled = false) {
    const ledger = new UsageLedger(this.store, this.now),
      u = this.store.get<UsageRecord>('usage', id)!;
    this.store.put('usage', { ...u, seconds });
    if (success) ledger.observe(id, { audioSeconds: seconds, source: 'measured' });
    ledger.finish(
      id,
      success ? 'success' : cancelled ? 'cancelled' : 'failed',
      success ? undefined : 'speech_failed',
    );
  }
  async transcribe(
    actorId: string,
    room: Room,
    bytes: Uint8Array,
    mime: string,
    signal?: AbortSignal,
    context?: import('./types.js').ModelContext,
  ) {
    if (!this.status().input || !this.stt) throw Error('Speech recognition is not configured');
    if (!isMember(this.store, room.id, actorId)) throw Error('Forbidden voice destination');
    const audio = await this.decoder.decode(bytes, mime, signal),
      id = this.reserve(actorId, room, 'stt', audio.seconds, context);
    try {
      const text = (await this.stt.transcribe(audio.wav, signal)).trim();
      signal?.throwIfAborted();
      if (!text || text.length > 20000) throw Error('Invalid transcript');
      this.finish(id, audio.seconds, true);
      return { text, rawAudioRetained: false };
    } catch (e) {
      this.finish(id, audio.seconds, false, signal?.aborted);
      throw e;
    }
  }
  async synthesize(
    actorId: string,
    room: Room,
    text: string,
    signal?: AbortSignal,
    context?: import('./types.js').ModelContext,
  ) {
    if (!this.status().output || !this.tts) throw Error('Speech output is not configured');
    if (!text.trim() || text.length > 1000) throw Error('Read at most 1000 characters at a time');
    const voice = this.store.get('characters', room.characterId)
      ? new CharacterCatalog(this.store).revision(room.characterId, room.revision).presentation
          .defaultVoice
      : '';
    if (voice && !this.tts.voices?.includes(voice)) throw Error('unsupported_character_voice');
    const id = this.reserve(actorId, room, 'tts', 60, context);
    try {
      const bytes = await this.tts.synthesize(text, signal, voice || undefined),
        audio = await this.decoder.decode(bytes, 'audio/wav', signal);
      signal?.throwIfAborted();
      this.finish(id, audio.seconds, true);
      return audio.wav;
    } catch (e) {
      this.finish(id, 60, false, signal?.aborted);
      throw e;
    }
  }
}
