import { VoiceRooms } from '../../../core/src/voice-room.js';
import type { SpeechService } from '../../../core/src/speech.js';
import { joinDiscordVoice } from './voice.js';
import { splitText } from './delivery.js';
import type { Room } from '../../../core/src/ports.js';
import { DiscordSettings } from './settings.js';
import { replyOrFallback } from './delivery.js';
import type { MediaService } from '../../../storage/src/media.js';
import { slashCommand } from './commands.js';
import {
  Client,
  Events,
  GatewayIntentBits,
  Partials,
  type Message,
  type Interaction,
} from 'discord.js';
import { DiscordAdapter, type DiscordPolicy } from './adapter.js';
import type { Engine } from '../../../core/src/engine.js';
export async function connectDiscord(
  engine: Engine,
  token: string,
  policy: DiscordPolicy,
  media?: MediaService,
  speech?: SpeechService,
) {
  const adapter = new DiscordAdapter(engine, policy, 1500, media);
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel],
  });
  let stopping = false;
  const jobs = new Set<Promise<unknown>>();
  const trackHandler =
    <T>(handler: (input: T) => Promise<unknown>) =>
    (input: T) => {
      if (stopping || engine.isStopping) return;
      const task = handler(input);
      jobs.add(task);
      void task.finally(() => jobs.delete(task)).catch(() => {});
      return task;
    };
  const announce = new Map<string, (text: string) => Promise<string>>();
  const voice = speech
    ? new VoiceRooms(
        engine,
        speech,
        (options) => joinDiscordVoice(client, options),
        async (guildId, text) => {
          await announce.get(guildId)?.(text);
        },
      )
    : undefined;
  if (voice)
    adapter.voice = {
      command: async (input, args, admin) => {
        if (
          !input.guildId ||
          !input.voiceChannelId ||
          !policy.voiceChannels?.has(input.voiceChannelId)
        )
          return '허용된 음성 채널에 먼저 참여해줘.';
        const [action] = args;
        try {
          if (action === 'start') {
            if (!admin) return '음성 시작은 지정 관리자만 할 수 있어.';
            announce.set(input.guildId, input.send);
            await voice.start(
              input.guildId,
              input.voiceChannelId,
              input.accountId,
              input.voiceParticipants ?? [],
            );
          } else if (action === 'consent')
            await voice.consent(input.guildId, input.voiceChannelId, input.senderId);
          else if (action === 'revoke')
            voice.withdraw(input.guildId, input.voiceChannelId, input.senderId);
          else if (action === 'reconnect') {
            if (!admin) return '음성 재연결은 지정 관리자만 할 수 있어.';
            voice.disconnected(input.guildId);
          } else if (action === 'status')
            return 'AI 음성 상태: ' + (voice.snapshot(input.guildId)?.state ?? 'stopped');
          else if (action === 'stop') await voice.stop(input.guildId);
          else return '!voice start|consent|revoke|stop|reconnect|status';
          return 'AI 음성 상태: ' + (voice.snapshot(input.guildId)?.state ?? 'stopped');
        } catch {
          return '음성 연결이나 공급자 설정을 확인해줘. 듣기는 시작하지 않았어.';
        }
      },
    };
  client.on(Events.VoiceStateUpdate, (_old, current) => {
    const snapshot = voice?.snapshot(current.guild.id);
    if (!snapshot) return;
    const channel = current.guild.channels.cache.get(snapshot.channelId);
    if (channel?.isVoiceBased())
      voice?.members(
        current.guild.id,
        [...channel.members.values()].filter((m) => !m.user.bot).map((m) => m.id),
      );
  });
  client.on(
    Events.MessageCreate,
    trackHandler(async (m: Message) => {
      if (!client.user || m.author.bot || m.system || m.author.system) return;
      try {
        const reference =
          m.reference?.messageId && m.reference.channelId === m.channelId
            ? await m.fetchReference().catch(() => undefined)
            : undefined;
        await adapter.handle({
          id: m.id,
          accountId: client.user.id,
          senderId: m.author.id,
          bot: m.author.bot,
          system: m.system || m.author.system,
          guildId: m.guildId ?? undefined,
          channelId: m.channelId,
          parentChannelId: m.channel.isThread() ? (m.channel.parentId ?? undefined) : undefined,
          threadId: m.channel.isThread() ? m.channelId : undefined,
          text: m.content,
          attachments: [...m.attachments.values()].map((a) => ({
            url: a.url,
            name: a.name,
            mime: a.contentType ?? undefined,
            size: a.size,
          })),
          mentioned: m.mentions.users.has(client.user.id),
          mentionTargets: [...m.mentions.users.keys()],
          replyAuthorId: reference?.author.id,
          replyTo: m.reference?.messageId,
          replyToBot: reference?.author.id === client.user.id,
          roles: m.member?.roles.cache.map((r) => r.id),
          voiceChannelId: m.member?.voice.channelId ?? undefined,
          voiceParticipants: m.member?.voice.channel?.members
            .filter((x) => !x.user.bot)
            .map((x) => x.id),
          typing: async () => {
            if ('sendTyping' in m.channel) await m.channel.sendTyping();
          },
          send: async (text, reply = true) => {
            const payload = {
              content: text,
              allowedMentions: { parse: [] as string[], repliedUser: false },
            };
            const channelSend = async () => {
              if (!m.channel.isSendable()) throw Error('Channel unavailable');
              return (
                await m.channel.send({
                  content: text,
                  allowedMentions: { parse: [], repliedUser: false },
                })
              ).id;
            };
            return reply
              ? replyOrFallback(
                  async () =>
                    (
                      await m.reply({
                        content: text,
                        allowedMentions: { parse: [], repliedUser: false },
                      })
                    ).id,
                  channelSend,
                )
              : channelSend();
          },
          sendFiles: async (text, files) => {
            const payload = {
              content: text,
              files: files.map((f) => ({ attachment: Buffer.from(f.bytes), name: f.name })),
              allowedMentions: { parse: [] as never[], repliedUser: false },
            };
            return replyOrFallback(
              async () => (await m.reply(payload)).id,
              async () => {
                if (!m.channel.isSendable()) throw Error('Channel unavailable');
                return (await m.channel.send(payload)).id;
              },
            );
          },
          react: async (emoji) => {
            await m.react(emoji);
          },
        });
      } catch {
        if (!engine.isStopping)
          engine.store.put('audit', {
            id: 'discord-error:' + Date.now(),
            platform: 'discord',
            category: 'adapter_failure',
            at: Date.now(),
          });
      }
    }),
  );
  client.on(
    Events.InteractionCreate,
    trackHandler(async (interaction: Interaction) => {
      if (!interaction.isChatInputCommand() || !client.user) return;
      try {
        const input = {
          id: interaction.id,
          accountId: client.user.id,
          senderId: interaction.user.id,
          bot: false,
          guildId: interaction.guildId ?? undefined,
          channelId: interaction.channelId,
          parentChannelId: interaction.channel?.isThread()
            ? (interaction.channel.parentId ?? undefined)
            : undefined,
          threadId: interaction.channel?.isThread() ? interaction.channelId : undefined,
          voiceChannelId:
            interaction.guild?.members.cache.get(interaction.user.id)?.voice.channelId ?? undefined,
          voiceParticipants: interaction.guild?.members.cache
            .get(interaction.user.id)
            ?.voice.channel?.members.filter((x) => !x.user.bot)
            .map((x) => x.id),
          text: '!' + interaction.commandName,
          mentioned: true,
          roles:
            interaction.member && 'roles' in interaction.member
              ? Array.isArray(interaction.member.roles)
                ? interaction.member.roles
                : interaction.member.roles.cache.map((r) => r.id)
              : [],
          send: async (text: string) => {
            if (!interaction.deferred) await interaction.deferReply({ flags: 64 });
            return (await interaction.editReply(text)).id;
          },
        };
        await adapter.command(
          input,
          slashCommand(interaction.commandName, interaction.options.getString('arguments') ?? ''),
        );
      } catch {
        if (!interaction.replied && !interaction.deferred)
          await interaction
            .reply({ content: '명령 처리 실패. 웹 상태를 확인해줘.', flags: 64 })
            .catch(() => {});
      }
    }),
  );
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      client.login(token),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(Error('Discord login timeout')), 15000);
      }),
    ]);
  } catch (error) {
    adapter.stop();
    client.destroy();
    throw error;
  } finally {
    clearTimeout(deadline);
  }
  return {
    client,
    adapter,
    sendRoom: async (room: Room, text: string) => {
      if (
        room.guildId
          ? !policy.guilds.has(room.guildId) ||
            !policy.channels.has((room.externalRoomId ?? '').split(':').at(-1)!) ||
            new DiscordSettings(engine.store).get(room.guildId).disabled
          : !policy.dmUsers.has(room.externalUserId ?? '')
      )
        throw Error('Destination denied');
      const channel = await client.channels.fetch(
        room.threadId ??
          (room.guildId ? (room.externalRoomId ?? '').split(':').at(-1)! : room.externalRoomId!),
      );
      if (!channel?.isSendable()) throw Error('Unavailable channel');
      let id = '';
      for (const content of splitText(text)) {
        id = (await channel.send({ content, allowedMentions: { parse: [] } })).id;
      }
      return id;
    },
    stop: async () => {
      stopping = true;
      adapter.stop();
      client.destroy();
      await voice?.stopAll();
      await Promise.allSettled([...jobs]);
    },
  };
}
