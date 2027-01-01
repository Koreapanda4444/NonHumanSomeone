import { DiscordAccess } from './access.js';
import { commandHelp, commandSpecs } from './command-spec.js';
import { ConversationPreferences } from '../../../core/src/conversation-preferences.js';
import { effectiveSettings } from '../../../core/src/effective-settings.js';
import {
  ParticipationPreferences,
  type ParticipationScope,
} from '../../../core/src/participation-preferences.js';
import {
  ParticipationModes,
  participationModeSchema,
} from '../../../core/src/participation-modes.js';
import { DiscordSettings } from './settings.js';
import { randomUUID } from 'node:crypto';
import type { Engine } from '../../../core/src/engine.js';
import { CharacterCatalog } from '../../../core/src/characters.js';
import { MemoryService, type Memory } from '../../../core/src/memory.js';
import { Links } from '../../../core/src/links.js';
import { actorFor, scopeFor } from '../../../core/src/scopes.js';
import type { Style } from '../../../core/src/style.js';
import { discordEvent, type DiscordInput, type DiscordPolicy } from './adapter.js';
export interface Command {
  name: string;
  args: string[];
}
export function parseCommand(text: string): Command | undefined {
  if (!text.trim().startsWith('!')) return;
  const [name, ...args] = text.trim().slice(1).split(/\s+/);
  return name ? { name: name.toLowerCase(), args } : undefined;
}
export const slashCommand = (name: string, args = ''): Command => ({
  name: name.toLowerCase(),
  args: args.trim() ? args.trim().split(/\s+/) : [],
});
export function commandAdmin(input: DiscordInput, policy: DiscordPolicy) {
  return (
    policy.admins.has(input.senderId) || (input.roles ?? []).some((r) => policy.adminRoles.has(r))
  );
}
export class DiscordCommands {
  constructor(
    readonly engine: Engine,
    readonly policy: DiscordPolicy,
    readonly voice?: {
      command: (input: DiscordInput, args: string[], admin: boolean) => Promise<string>;
    },
  ) {}
  async execute(input: DiscordInput, command: Command) {
    const event = discordEvent(input, this.engine.clock.now());
    const result = await this.engine.inbox.receive(
      { ...event, text: command.name === 'link' ? '[account verification]' : event.text },
      async () => this.run(input, command),
    );
    return result;
  }
  private async run(input: DiscordInput, command: Command) {
    if (!commandSpecs.some((item) => item.name === command.name)) return commandHelp(command.name);
    const { store } = this.engine;
    const guildSettings = new DiscordSettings(store);
    const event = discordEvent(input, this.engine.clock.now()),
      room = guildSettings.apply(this.engine.roomFor(event)),
      actorId = actorFor(store, event),
      now = this.engine.clock.now();
    const [arg, second] = command.args;
    const access = new DiscordAccess(store, this.policy);
    const capability =
      command.name === 'mode'
        ? 'participation'
        : command.name === 'persona'
          ? 'character'
          : command.name;
    const scope =
      (command.name === 'mode' && !['server', 'limits'].includes(arg ?? '')) ||
      (command.name === 'persona' && arg === 'channel') ||
      ['reset', 'voice'].includes(command.name)
        ? 'channel'
        : 'guild';
    const admin =
      access.bootstrap(input) ||
      (['character', 'participation', 'server', 'style', 'image', 'voice', 'reset'].includes(
        capability,
      ) &&
        access.can(input, capability as import('./access.js').DiscordCapability, scope));
    if (command.name === 'access') {
      if (!input.guildId || !access.bootstrap(input))
        return '지정된 초기 관리자만 권한 위임을 관리할 수 있어.';
      const [action, level, subject, id, ...caps] = command.args;
      if (!arg || arg === 'status')
        return JSON.stringify({
          guild: access.read(input, 'guild'),
          channel: access.read(input, 'channel'),
        });
      if (
        !['grant', 'revoke'].includes(action ?? '') ||
        !['guild', 'channel'].includes(level ?? '') ||
        !['user', 'role'].includes(subject ?? '') ||
        !id ||
        (action === 'revoke' && caps.length)
      )
        return '!access grant|revoke guild|channel user|role ID [character|participation|server|style|image|voice|reset ...]';
      try {
        access.set(
          input,
          level as 'guild' | 'channel',
          subject as 'user' | 'role',
          id,
          action === 'revoke' ? [] : caps,
        );
        return '관리 권한 위임을 반영했어. 현재 Discord 역할을 매 명령마다 다시 확인해.';
      } catch {
        return '권한 범위와 안정적인 사용자·역할 ID를 확인해줘.';
      }
    }
    const read = new Set(['help', 'status', 'mode', 'participation', 'preference']);
    if (
      !read.has(command.name) &&
      !['link', 'memory', 'reset', 'voice'].includes(command.name) &&
      !admin
    )
      return '관리자를 먼저 지정해야 이 명령을 사용할 수 있어.';
    if (command.name === 'voice')
      return this.voice
        ? this.voice.command(input, command.args, admin)
        : '음성 기능이 설정되지 않았어.';
    if (command.name === 'help') return commandHelp(arg);
    if (command.name === 'preference') {
      const prefs = new ConversationPreferences(store);
      if (!arg || arg === 'status')
        return '내 대화 선호: ' + JSON.stringify(prefs.read(actorId, room));
      if (arg === 'reset') {
        prefs.clear(actorId, room);
        return '이 방의 내 대화 선호를 기본값으로 돌렸어.';
      }
      if (!['address', 'speech', 'jokes', 'length'].includes(arg))
        return '!preference address|speech|jokes|length VALUE 또는 reset';
      try {
        const value = arg === 'address' ? command.args.slice(1).join(' ') : second;
        const parsed =
          arg === 'jokes' ? (value === 'on' ? true : value === 'off' ? false : value) : value;
        return (
          '내 대화 선호: ' +
          JSON.stringify(prefs.set(actorId, room, { ...prefs.read(actorId, room), [arg]: parsed }))
        );
      } catch {
        return '호칭 40자 이하 · speech casual|polite|mixed · jokes on|off · length short|normal|rich';
      }
    }
    if (command.name === 'participation') {
      const preferences = new ParticipationPreferences(store);
      if (!arg || arg === 'status')
        return `나에 대한 자동 참여: ${preferences.status(actorId, room).automatic ? '허용' : '거부'} · 직접 요청은 유지돼.`;
      const scope = second ?? 'room';
      if (
        !['on', 'off', 'inherit'].includes(arg) ||
        !['room', 'guild', 'global'].includes(scope) ||
        (scope === 'guild' && !room.guildId) ||
        command.args.length > 2
      )
        return '!participation on|off|inherit [room|guild|global]';
      const result = preferences.set(
        actorId,
        room,
        scope as ParticipationScope,
        arg === 'inherit' ? undefined : arg === 'on',
      );
      return `나에 대한 자동 참여: ${result.automatic ? '허용' : '거부'} · 범위: ${scope} · 상위 거부는 유지돼.`;
    }
    if (command.name === 'mode') {
      const modes = new ParticipationModes(store);
      const status = () => {
        const result = modes.resolve(room);
        return `참여 모드: ${result.mode} · 출처: ${result.source} · 후속: ${modes.window(room).windowMs / 1000}초`;
      };
      if (!arg || arg === 'status') return status();
      if (arg === 'limits' && command.args.length === 1)
        return `자율 참여 한도: ${JSON.stringify(this.engine.autonomyQuota.limits(room))}`;
      if (arg === 'targets' && command.args.length === 1)
        return `자동 참여 허용 대상: ${JSON.stringify(new ParticipationPreferences(store).targets(room))}`;
      if (!admin) return '소유자 또는 이 범위의 관리자만 참여 모드를 바꿀 수 있어.';
      if (arg === 'targets') {
        const preferences = new ParticipationPreferences(store);
        try {
          const value =
            second === 'inherit'
              ? null
              : second === 'all'
                ? { mode: 'all', actorIds: [] }
                : second === 'selected'
                  ? {
                      mode: 'selected',
                      actorIds: command.args
                        .slice(2)
                        .map((senderId) => actorFor(store, { ...event, senderId })),
                    }
                  : undefined;
          if (value === undefined)
            return '!mode targets all|selected [플랫폼 사용자 ID...]|inherit';
          return `자동 참여 허용 대상: ${JSON.stringify(preferences.setTargets(room, value))}`;
        } catch {
          return '현재 방 참여자의 플랫폼 ID로 허용 대상을 지정해줘.';
        }
      }
      if (arg === 'limits') {
        if (command.args.length < 4 || command.args.length > 5)
          return '!mode limits 간격초 방별시간당 서버시간당 [연속상한]';
        try {
          const limits = this.engine.autonomyQuota.set(room, 'guild', {
            minIntervalMs: Number(second) * 1000,
            roomHourly: Number(command.args[2]),
            guildHourly: Number(command.args[3]),
            maxConsecutive: command.args[4] === undefined ? 1 : Number(command.args[4]),
          });
          return `이 서버의 자율 참여 한도: ${JSON.stringify(limits)}`;
        } catch {
          return '!mode limits 간격초 방별시간당 서버시간당 [연속상한]';
        }
      }
      if (arg === 'timeout') {
        if (command.args.length !== 2) return '!mode timeout 1~600 또는 !mode timeout inherit';
        const seconds = second === 'inherit' ? undefined : Number(second);
        if (seconds !== undefined && (!Number.isInteger(seconds) || seconds < 1 || seconds > 600))
          return '!mode timeout 1~600 또는 !mode timeout inherit';
        const value = modes.setWindow(room, seconds === undefined ? undefined : seconds * 1000);
        return `후속 발언 시간: ${value.windowMs / 1000}초 · 출처: ${value.source}`;
      }
      const server = arg === 'server';
      const value = server ? second : arg;
      if (server && !input.guildId) return '서버 기본값은 허용된 서버 채널에서 바꿔줘.';
      if (!value || command.args.length > (server ? 2 : 1))
        return '!mode MODE|inherit 또는 !mode server MODE|inherit';
      if (['inherit', 'reset'].includes(value.toLowerCase())) {
        if (server) modes.setGuild(input.guildId!, undefined);
        else modes.resetRoom(room);
      } else {
        const parsed = participationModeSchema.safeParse(value.toUpperCase());
        if (!parsed.success) return '!mode OFF|MENTION|CONVERSATION|AUTO|ALWAYS|inherit';
        if (server) modes.setGuild(input.guildId!, parsed.data);
        else modes.setRoom(room, parsed.data);
      }
      return status();
    }
    if (command.name === 'status') {
      const effective = effectiveSettings(
        store,
        room,
        new CharacterCatalog(store).revision(room.characterId, room.revision),
      );
      return `provider: ${this.engine.provider.name}\ncharacter: ${effective.characterId}\nrevision: ${effective.revision}\nreply style: ${effective.style.length}\npersona age relation: ${effective.style.relation}\nparticipation mode: ${effective.participation.mode} (${effective.participation.source})\nresponses enabled: ${effective.enabled}\nimages: ${effective.images.enabled} (global=${effective.images.global}, guild=${effective.images.guild}, room=${effective.images.room}, configured=${effective.images.configured})\nmemory ttl days: ${this.engine.options.ttlDays ?? 30}\nmessages: ${this.engine.turns(room.id).filter((t) => !t.deleted && t.segment === room.segment).length}`;
    }
    if (command.name === 'link') {
      if (input.guildId) return '계정 연결은 본인 DM에서만 확인할 수 있어.';
      if (!arg) return '!link CODE';
      try {
        new Links(store).verify(arg, event, now);
        return 'DM 소유 확인이 끝났어. 웹에서 대상 계정을 확인해줘. 기억 공유는 별도 설정이야.';
      } catch {
        return '연결 코드가 잘못되었거나 만료되었어.';
      }
    }
    if (command.name === 'memory' || command.name === 'reset') {
      if (input.guildId) {
        if (command.name === 'reset' && admin) {
          this.engine.conversations.clearRoom(room.id);
          store.put('rooms', {
            ...room,
            segment: randomUUID(),
            policyVersion: room.policyVersion + 1,
          });
          return '이 공동 대화의 새 구간을 시작했어. 이전 기록은 보존돼.';
        }
        return '개인 기억 관리는 DM 또는 웹에서 해줘.';
      }
      if (command.name === 'reset' || arg === 'reset' || arg === 'clear') {
        this.engine.conversations.clearRoom(room.id);
        const service = new MemoryService(store);
        for (const m of store
          .list<Memory>('memories')
          .filter(
            (m) => m.ownerId === actorId && m.scopeId === scopeFor(room) && m.status !== 'deleted',
          ))
          service.delete({ actorId, room, now, cap: room.rating }, m.id);
        const current = store.get<typeof room>('rooms', room.id)!;
        store.put('rooms', {
          ...current,
          segment: randomUUID(),
          policyVersion: current.policyVersion + 1,
        });
        return '이 개인 대화의 기억과 문맥을 초기화했어.';
      }
      return `개인 기억: ${store.list<Memory>('memories').filter((m) => m.ownerId === actorId && m.scopeId === scopeFor(room) && m.status === 'approved').length}건 · 만료 기본 90일`;
    }
    if (!input.guildId) return '서버 설정은 허용된 Discord 서버 채널에서 바꿔줘.';
    if (command.name === 'server') {
      const key = 'discord-guild:' + input.guildId;
      const old = store.get<{ id: string; disabled?: boolean }>('settings', key);
      if (arg === 'off' || arg === 'on')
        guildSettings.update(input.guildId, { disabled: arg === 'off' });
      return `서버 답장: ${arg === 'off' || (arg !== 'on' && old?.disabled) ? '중지' : '사용'}`;
    }
    if (command.name === 'style') {
      if (!['short', 'normal', 'rich'].includes(arg ?? '')) return '!style short|normal|rich';
      const key = 'room-style:' + room.id;
      guildSettings.update(input.guildId, { style: arg });
      return `답장 길이: ${arg}`;
    }
    if (command.name === 'image') {
      if (!['on', 'off'].includes(arg ?? '')) return '!image on|off';
      guildSettings.update(input.guildId, { images: arg === 'on' });
      const effective = effectiveSettings(
        store,
        store.get<typeof room>('rooms', room.id)!,
        new CharacterCatalog(store).revision(room.characterId, room.revision),
      );
      return `이미지 생성: ${arg} · 최종: ${effective.images.enabled ? '사용' : '꺼짐'} (전역=${effective.images.global}, 공급자 설정=${effective.images.configured})`;
    }
    if (command.name === 'persona') {
      if (arg === 'channel') {
        if (!second || command.args.length !== 2) return '!persona channel ID|inherit';
        try {
          guildSettings.setChannel(
            input.guildId,
            input.channelId,
            second === 'inherit' ? undefined : second,
          );
          return `채널 캐릭터: ${guildSettings.assignment(store.get<typeof room>('rooms', room.id)!).characterId}`;
        } catch {
          return '활성 캐릭터 ID를 확인해줘.';
        }
      }

      const suffix = arg?.match(/^(.*)-(up|same|down)$/);
      const id = suffix?.[1] ?? arg,
        relation = second ?? suffix?.[2] ?? 'same';
      if (!id || !['up', 'same', 'down'].includes(relation) || command.args.length > 2)
        return '!persona ID up|same|down';
      try {
        guildSettings.update(input.guildId, { characterId: id, relation });
        return `캐릭터: ${id} · 관계: ${relation}`;
      } catch {
        return '활성 캐릭터 ID와 관계 설정을 확인해줘.';
      }
    }
    return '알 수 없는 명령이야. !help';
  }
}
