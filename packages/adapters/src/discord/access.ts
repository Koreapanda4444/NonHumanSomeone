import { z } from 'zod';
import type { Repository } from '../../../core/src/ports.js';
import { actorFor } from '../../../core/src/scopes.js';
import type { DiscordInput, DiscordPolicy } from './adapter.js';
import { discordEvent } from './adapter.js';
export const discordCapabilities = [
  'character',
  'participation',
  'server',
  'style',
  'image',
  'voice',
  'reset',
] as const;
export type DiscordCapability = (typeof discordCapabilities)[number];
const capabilities = z.array(z.enum(discordCapabilities)).max(7);
interface AccessRecord {
  id: string;
  users: Record<string, DiscordCapability[]>;
  roles: Record<string, DiscordCapability[]>;
}
export class DiscordAccess {
  constructor(
    readonly store: Repository,
    readonly policy: DiscordPolicy,
  ) {}
  bootstrap(input: DiscordInput) {
    return (
      this.policy.admins.has(input.senderId) ||
      (input.roles ?? []).some((r) => this.policy.adminRoles.has(r)) ||
      this.store.get<{ id: string; role: string }>(
        'users',
        actorFor(this.store, discordEvent(input, 0)),
      )?.role === 'owner'
    );
  }
  private key(input: DiscordInput, scope: 'guild' | 'channel') {
    if (!input.guildId) throw Error('Guild required');
    return (
      'discord-access:' +
      JSON.stringify([input.guildId, scope, scope === 'channel' ? input.channelId : ''])
    );
  }
  read(input: DiscordInput, scope: 'guild' | 'channel') {
    const id = this.key(input, scope);
    return this.store.get<AccessRecord>('settings', id) ?? { id, users: {}, roles: {} };
  }
  can(input: DiscordInput, capability: DiscordCapability, scope: 'guild' | 'channel' = 'channel') {
    if (this.bootstrap(input)) return true;
    if (!input.guildId) return false;
    const inputs =
      scope === 'guild'
        ? [input]
        : [
            input,
            ...(input.parentChannelId ? [{ ...input, channelId: input.parentChannelId }] : []),
          ];
    const records = [
      this.read(input, 'guild'),
      ...(scope === 'channel' ? inputs.map((i) => this.read(i, 'channel')) : []),
    ];
    return records.some((r) =>
      [
        ...(r.users[input.senderId] ?? []),
        ...(input.roles ?? []).flatMap((role) => r.roles[role] ?? []),
      ].includes(capability),
    );
  }
  set(
    input: DiscordInput,
    scope: 'guild' | 'channel',
    subject: 'user' | 'role',
    id: string,
    allow: unknown,
  ) {
    // Only bootstrap managers can delegate: a channel grant cannot promote itself to server manager.
    if (!this.bootstrap(input))
      throw Error('Only designated bootstrap managers can change delegation');
    if (!/^[\w-]{1,100}$/.test(id)) throw Error('Stable platform ID required');
    const value = capabilities.parse(allow),
      record = this.read(input, scope),
      field = subject === 'user' ? 'users' : 'roles';
    const next = { ...record, [field]: { ...record[field], [id]: [...new Set(value)] } };
    if (!value.length) delete next[field][id];
    this.store.put('settings', next);
    return next;
  }
}
