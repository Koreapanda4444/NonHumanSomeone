import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { identityKey } from '../../../packages/core/src/scopes.js';
import type { Repository } from '../../../packages/core/src/ports.js';
export interface User {
  id: string;
  name: string;
  role: 'owner' | 'member';
  password: string;
  salt: string;
}
export interface Session {
  id: string;
  userId: string;
  expiresAt: number;
  createdAt: number;
}
interface Invite {
  id: string;
  expiresAt: number;
  used: boolean;
}
const token = () => randomBytes(32).toString('base64url');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export class Auth {
  constructor(
    readonly store: Repository,
    private setupToken: string,
    private now = () => Date.now(),
  ) {}
  publicUser(user: User) {
    return { id: user.id, name: user.name, role: user.role };
  }
  createUser(name: string, password: string, role: User['role']) {
    if (!name.trim() || name.length > 80 || password.length < 12 || password.length > 256)
      throw Error('Name and password (12–256 characters) required');
    if (this.store.list<User>('users').some((u) => u.name === name))
      throw Error('Name already exists');
    const salt = randomBytes(16).toString('hex');
    const user: User = {
      id: token(),
      name,
      role,
      salt,
      password: scryptSync(password, salt, 64).toString('hex'),
    };
    this.store.put('users', user);
    this.store.put('identities', {
      id: identityKey('web', 'local', user.id),
      platform: 'web',
      accountId: 'local',
      externalId: user.id,
      userId: user.id,
      active: true,
    });
    return user;
  }
  setup(code: string, name: string, password: string) {
    return this.store.transaction(() => {
      if (this.store.list('users').length || !code || digest(code) !== digest(this.setupToken))
        throw Error('Setup unavailable');
      return this.createUser(name, password, 'owner');
    });
  }
  login(name: string, password: string) {
    const user = this.store.list<User>('users').find((u) => u.name === name);
    const actual = scryptSync(password.slice(0, 256), user?.salt ?? 'synthetic-missing-user', 64);
    if (!user || !timingSafeEqual(actual, Buffer.from(user.password, 'hex')))
      throw Error('Invalid credentials');
    return this.session(user.id);
  }
  session(userId: string) {
    const raw = token();
    const session: Session = {
      id: digest(raw),
      userId,
      expiresAt: this.now() + 7 * 86400000,
      createdAt: this.now(),
    };
    this.store.put('sessions', session);
    return { token: raw, session, user: this.publicUser(this.store.get<User>('users', userId)!) };
  }
  resolve(raw?: string) {
    const s = raw ? this.store.get<Session>('sessions', digest(raw)) : undefined;
    return s && s.expiresAt > this.now()
      ? { session: s, user: this.store.get<User>('users', s.userId)! }
      : undefined;
  }
  logout(raw: string) {
    this.store.remove('sessions', digest(raw));
  }
  invite(actorId: string) {
    if (this.store.get<User>('users', actorId)?.role !== 'owner') throw Error('Owner required');
    const raw = token();
    this.store.put('invites', {
      id: digest(raw),
      expiresAt: this.now() + 86400000,
      used: false,
    } satisfies Invite);
    return raw;
  }
  accept(raw: string, name: string, password: string) {
    return this.store.transaction(() => {
      const invite = this.store.get<Invite>('invites', digest(raw));
      if (!invite || invite.used || invite.expiresAt <= this.now())
        throw Error('Invalid or expired invite');
      if (this.store.list<User>('users').some((u) => u.name === name))
        throw Error('Name already exists');
      const user = this.createUser(name, password, 'member');
      this.store.put('invites', { ...invite, used: true });
      return user;
    });
  }
}
