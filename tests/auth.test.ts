import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Auth } from '../apps/server/src/auth.js';
test('C28 one-time owner setup invites sessions and role checks resist replay and expiration', () => {
  const s = new SqliteRepository();
  let now = 100;
  const auth = new Auth(s, 'synthetic-setup', () => now);
  assert.throws(() => auth.setup('wrong', 'owner', 'synthetic-passphrase'));
  const owner = auth.setup('synthetic-setup', 'owner', 'synthetic-passphrase');
  assert.throws(() => auth.createUser('owner', 'synthetic-passphrase', 'member'), /already exists/);
  assert.throws(() => auth.setup('synthetic-setup', 'another', 'synthetic-passphrase'));
  const login = auth.login('owner', 'synthetic-passphrase');
  assert.equal(auth.resolve(login.token)?.user.id, owner.id);
  auth.logout(login.token);
  assert.equal(auth.resolve(login.token), undefined);
  const invite = auth.invite(owner.id),
    member = auth.accept(invite, 'member', 'synthetic-passphrase');
  assert.throws(() => auth.accept(invite, 'again', 'synthetic-passphrase'));
  assert.throws(() => auth.invite(member.id));
  const expired = auth.invite(owner.id);
  now += 86400000;
  assert.throws(() => auth.accept(expired, 'late', 'synthetic-passphrase'));
  assert.doesNotMatch(JSON.stringify(s.list('users')), /synthetic-passphrase/);
  s.close();
});
