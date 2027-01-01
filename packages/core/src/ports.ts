export interface Entity {
  id: string;
}
export type Table =
  | 'users'
  | 'identities'
  | 'links'
  | 'grants'
  | 'characters'
  | 'character_revisions'
  | 'bindings'
  | 'rooms'
  | 'members'
  | 'segments'
  | 'turns'
  | 'memories'
  | 'memory_sources'
  | 'summaries'
  | 'interaction_states'
  | 'schedules'
  | 'inbox'
  | 'outbox'
  | 'deliveries'
  | 'settings'
  | 'media'
  | 'usage'
  | 'audit'
  | 'sessions'
  | 'invites'
  | 'tombstones'
  | 'imports';
export interface Repository {
  get<T extends Entity>(table: Table, id: string): T | undefined;
  list<T extends Entity>(table: Table): T[];
  put<T extends Entity>(table: Table, value: T): void;
  remove(table: Table, id: string): void;
  transaction<T>(work: () => T): T;
}
export interface Room extends Entity {
  name: string;
  kind: 'personal' | 'group' | 'temporary';
  ownerId: string;
  platform: 'web' | 'discord' | 'instagram';
  accountId: string;
  guildId?: string;
  externalRoomId?: string;
  externalUserId?: string;
  threadId?: string;
  characterId: string;
  revision: number;
  segment: string;
  archived?: boolean;
  createdAt?: number;
  rating: 0 | 12 | 15 | 17;
  policyVersion: number;
}
export interface Member extends Entity {
  roomId: string;
  userId: string;
  role: 'owner' | 'member';
}
