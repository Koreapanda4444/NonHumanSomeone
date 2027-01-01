import { Readable } from 'node:stream';
import prism from 'prism-media';
import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  entersState,
  VoiceConnectionStatus,
  AudioPlayerStatus,
  EndBehaviorType,
  NoSubscriberBehavior,
} from '@discordjs/voice';
import type { Client } from 'discord.js';
import type { VoiceJoin, VoiceHandle } from '../../../core/src/voice-room.js';
import { wav } from '../../../providers/src/audio.js';
export async function joinDiscordVoice(client: Client, options: VoiceJoin): Promise<VoiceHandle> {
  const guild = await client.guilds.fetch(options.guildId);
  const connection = joinVoiceChannel({
    guildId: guild.id,
    channelId: options.channelId,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false,
  });
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 15000);
  } catch (e) {
    connection.destroy();
    throw e;
  }
  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Stop } });
  connection.subscribe(player);
  const active = new Set<Readable>();
  let stopped = false;
  const pause = () => {
    for (const stream of active) stream.destroy();
    active.clear();
    player.stop(true);
  };
  const disconnected = () => {
    if (!stopped) {
      pause();
      options.onDisconnect?.();
    }
  };
  connection.on(VoiceConnectionStatus.Disconnected, disconnected);
  connection.on('error', disconnected);
  const speaking = (speaker: string) => {
    if (stopped || !options.canCapture(speaker)) return;
    const finish = options.onSpeaking?.(speaker);
    if (options.onSpeaking && !finish) return;
    let completed = false;
    const complete = (bytes?: Uint8Array) => {
      if (completed) return;
      completed = true;
      if (finish) finish(bytes);
      else if (bytes) options.onAudio(speaker, bytes);
    };
    const opus = connection.receiver.subscribe(speaker, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: 700 },
    });
    const decoder = new prism.opus.Decoder({ rate: 16000, channels: 1, frameSize: 320 });
    active.add(opus);
    active.add(decoder);
    const chunks: Buffer[] = [];
    let size = 0;
    const clean = () => {
      active.delete(opus);
      active.delete(decoder);
      complete();
    };
    opus.on('error', () => {
      decoder.destroy();
      clean();
    });
    decoder.on('error', () => {
      opus.destroy();
      clean();
    });
    decoder.on('data', (chunk: Buffer) => {
      if (!options.canCapture(speaker) || size + chunk.length > 60 * 32000) {
        chunks.length = 0;
        opus.destroy();
        decoder.destroy();
        clean();
        return;
      }
      size += chunk.length;
      chunks.push(chunk);
    });
    decoder.on('end', () => {
      if (size && chunks.length && options.canCapture(speaker))
        complete(wav(Buffer.concat(chunks)));
      clean();
      chunks.length = 0;
    });
    decoder.once('close', () => {
      chunks.length = 0;
      complete();
    });
    opus.pipe(decoder);
  };
  connection.receiver.speaking.on('start', speaking);
  return {
    pause,
    stopPlayback: () => {
      player.stop(true);
    },
    stop: () => {
      stopped = true;
      pause();
      connection.receiver.speaking.off('start', speaking);
      connection.off(VoiceConnectionStatus.Disconnected, disconnected);
      connection.off('error', disconnected);
      connection.destroy();
    },
    play: async (bytes, signal) => {
      signal.throwIfAborted();
      if (stopped) throw Error('Voice stopped');
      const resource = createAudioResource(Readable.from(Buffer.from(bytes)));
      const abort = () => player.stop(true);
      signal.addEventListener('abort', abort, { once: true });
      try {
        player.play(resource);
        await entersState(player, AudioPlayerStatus.Idle, 60000);
        signal.throwIfAborted();
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
  };
}
