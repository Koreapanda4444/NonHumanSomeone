import { receiveRemoteMedia, type RemoteAttachment } from '../remote-media.js';
import { DeliveryCancelled } from '../../../core/src/outbox.js';
import { TypingLease } from '../../../core/src/delivery-timing.js';
import { compositionSettings } from '../../../core/src/message-composition.js';
import { eventKey } from '../../../core/src/types.js';
import { sendAttachments } from './delivery.js';
import type { MediaService } from '../../../storage/src/media.js';
import { sendChunks } from './delivery.js';
import { DiscordSettings } from './settings.js';
import { sendFailure } from '../../../core/src/failures.js';
import { DiscordCommands, parseCommand, type Command } from './commands.js';
import type { Engine } from '../../../core/src/engine.js';
import { incomingSchema, type IncomingEvent } from '../../../core/src/types.js';
import { BurstBuffer } from '../../../core/src/bursts.js';
import { ParticipationModes } from '../../../core/src/participation-modes.js';
import { roomKey } from '../../../core/src/types.js';
export interface DiscordPolicy {
  guilds: Set<string>;
  channels: Set<string>;
  dmUsers: Set<string>;
  admins: Set<string>;
  adminRoles: Set<string>;
  voiceChannels?: Set<string>;
}
export interface DiscordInput {
  id: string;
  accountId: string;
  senderId: string;
  bot: boolean;
  system?: boolean;
  guildId?: string;
  channelId: string;
  parentChannelId?: string;
  threadId?: string;
  text: string;
  mentioned: boolean;
  mentionTargets?: string[];
  replyAuthorId?: string;
  replyTo?: string;
  replyToBot?: boolean;
  roles?: string[];
  voiceChannelId?: string;
  voiceParticipants?: string[];
  attachments?: RemoteAttachment[];
  send: (text: string, reply?: boolean) => Promise<string>;
  typing?: () => Promise<void>;
  react?: (emoji: string) => Promise<void>;
  sendFiles?: (text: string, files: { name: string; bytes: Uint8Array }[]) => Promise<string>;
}
export function allowed(input: DiscordInput, policy: DiscordPolicy) {
  return (
    !input.bot &&
    !input.system &&
    input.senderId !== input.accountId &&
    (input.guildId
      ? policy.guilds.has(input.guildId) &&
        policy.channels.has(input.parentChannelId ?? input.channelId)
      : policy.dmUsers.has(input.senderId))
  );
}
export function discordEvent(input: DiscordInput, at: number): IncomingEvent {
  return incomingSchema.parse({
    eventId: input.id,
    platform: 'discord',
    accountId: input.accountId,
    roomId: input.guildId
      ? input.guildId + ':' + (input.parentChannelId ?? input.channelId)
      : input.channelId,
    threadId: input.threadId,
    guildId: input.guildId,
    senderId: input.senderId,
    text:
      input.text.replace(new RegExp(`<@!?${input.accountId}>`, 'g'), '').trim() ||
      (input.attachments?.length ? '첨부파일을 함께 확인해줘.' : ''),
    occurredAt: at,
    direct: !input.guildId,
    mentioned: input.mentionTargets
      ? input.mentionTargets.includes(input.accountId)
      : input.mentioned,
    mentionTargets: input.mentionTargets,
    replyAuthorId: input.replyAuthorId,
    bot: input.bot,
    replyTo: input.replyTo,
    replyToBot: input.replyAuthorId
      ? input.replyAuthorId === input.accountId
      : (input.replyToBot ?? false),
    otherTarget: Boolean(
      input.replyTo &&
      (input.replyAuthorId ? input.replyAuthorId !== input.accountId : !input.replyToBot),
    ),
    kind: input.system ? 'system' : input.text.trim().startsWith('!') ? 'command' : 'message',
  });
}
export class DiscordAdapter {
  voice?: { command: (input: DiscordInput, args: string[], admin: boolean) => Promise<string> };
  readonly bursts: BurstBuffer;
  private abort = new AbortController();
  private stopped = false;
  private typingLeases = new Set<TypingLease>();
  private subscriptions = new Set<() => void>();
  constructor(
    readonly engine: Engine,
    readonly policy: DiscordPolicy,
    delay = 1500,
    readonly media?: MediaService,
    readonly mediaTransport: typeof fetch = fetch,
  ) {
    this.bursts = new BurstBuffer(delay);
  }
  private prepareRoom(event: IncomingEvent) {
    const existed = this.engine.store.get('rooms', roomKey(event));
    const room = new DiscordSettings(this.engine.store).apply(this.engine.roomFor(event));
    if (!existed)
      new ParticipationModes(this.engine.store).initializeNewRoom(
        room,
        event.direct ? 'ALWAYS' : 'CONVERSATION',
      );
    return room;
  }
  async command(input: DiscordInput, command: Command) {
    if (this.stopped || this.engine.isStopping) return;
    if (!allowed(input, this.policy)) return;
    this.prepareRoom(discordEvent(input, this.engine.clock.now()));
    const text = await new DiscordCommands(this.engine, this.policy, this.voice).execute(
      input,
      command,
    );
    if (text && !this.stopped && !this.engine.isStopping) await input.send(text);
    return text;
  }
  private pendingMedia = new Map<
    string,
    Promise<import('../../../core/src/engine.js').Turn | string | undefined>
  >();
  handle(input: DiscordInput) {
    const key = JSON.stringify([input.accountId, input.id]);
    const prior = this.pendingMedia.get(key);
    if (prior) return prior;
    const work = this.process(input).finally(() => this.pendingMedia.delete(key));
    this.pendingMedia.set(key, work);
    return work;
  }
  private async process(input: DiscordInput) {
    if (this.stopped || this.engine.isStopping) return;
    if (!allowed(input, this.policy)) return;
    const event = discordEvent(input, this.engine.clock.now());
    if (this.engine.inbox.has(event)) return;
    if (!event.text) return;
    const command = parseCommand(event.text);
    if (command) return this.command(input, command);
    const settings = new DiscordSettings(this.engine.store);
    if (input.guildId && settings.get(input.guildId).disabled) return;
    this.prepareRoom(event);
    if (input.attachments?.length) {
      const received = this.media
        ? await receiveRemoteMedia(
            this.engine,
            this.media,
            event,
            input.attachments,
            this.mediaTransport,
            this.abort.signal,
          )
        : {
            attachments: [],
            attachmentIssues: [{ index: 0, reason: '첨부 파일 저장소가 설정되지 않았어.' }],
          };
      Object.assign(event, received);
    }
    if (this.stopped || this.abort.signal.aborted) return;
    const merged = await this.bursts.push(event);
    if (!merged) return;
    const root = eventKey(merged) + ':assistant',
      room = this.engine.roomFor(merged);
    const typing =
      input.typing && compositionSettings(this.engine.store, room.id).typing
        ? new TypingLease(input.typing, () => {
            const t = this.engine.findTurn(root);
            return Boolean(t && t.behavior !== 'REACT' && this.engine.deliveryAllowed(t));
          })
        : undefined;
    if (typing) this.typingLeases.add(typing);
    const unsubscribe = this.engine.progress.subscribe((p) => {
      if (p.turnId !== root) return;
      if (['generating', 'checking'].includes(p.status)) typing?.start();
      else typing?.stop();
    });
    this.subscriptions.add(unsubscribe);
    let turn: import('../../../core/src/engine.js').Turn | undefined;
    try {
      turn = await this.engine.receive(
        merged,
        async (text, turn) => {
          if (turn?.attachmentIds?.length) {
            if (turn.reactionKind && (!this.media || !input.sendFiles))
              return input.send('알겠어.');
            if (!this.media) throw Error('Attachment storage unavailable');
            return sendAttachments(this.engine, merged, input, turn, this.media);
          }
          if (turn?.behavior === 'REACT' && turn.reactionKind === 'emoji' && input.react) {
            try {
              await input.react(text);
              return 'reaction:' + input.id;
            } catch (error) {
              if (![10014, 50013].includes(Number((error as { code?: unknown }).code))) throw error;
              if (!this.engine.deliveryAllowed(turn)) throw new DeliveryCancelled();
              return input.send('알겠어.');
            }
          }
          return sendChunks(
            this.engine.outbox,
            merged,
            input,
            text,
            () => !this.stopped && (!turn || this.engine.deliveryAllowed(turn)),
            turn?.pieces,
          );
        },
        this.abort.signal,
      );
    } finally {
      unsubscribe();
      typing?.stop();
      if (typing) this.typingLeases.delete(typing);
      this.subscriptions.delete(unsubscribe);
    }
    if (turn && !this.stopped)
      await sendFailure(this.engine, merged, turn, (text) => input.send(text));
    return turn;
  }
  stop() {
    this.stopped = true;
    this.abort.abort();
    this.bursts.cancel();
    for (const typing of this.typingLeases) typing.stop();
    this.typingLeases.clear();
    for (const unsubscribe of this.subscriptions) unsubscribe();
    this.subscriptions.clear();
  }
  async stopAndDrain() {
    this.stop();
    await Promise.allSettled(this.pendingMedia.values());
  }
  stats() {
    return {
      pending: this.pendingMedia.size,
      typing: this.typingLeases.size,
      subscriptions: this.subscriptions.size,
      stopped: this.stopped,
    };
  }
}
