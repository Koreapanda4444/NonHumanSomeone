import test from 'node:test';
import assert from 'node:assert/strict';
import { quiet, Schedules, type Schedule } from '../packages/core/src/schedules.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
import type { Room } from '../packages/core/src/ports.js';
test('C27 quiet hours include midnight with timezone and exclude exact end boundary', () => {
  assert.ok(quiet(Date.parse('2026-12-28T15:00:00Z'), 'Asia/Seoul'));
  assert.equal(quiet(Date.parse('2026-12-28T23:00:00Z'), 'Asia/Seoul'), false);
});
test('C27 cancelled and startup-backlog schedules never send; each due item runs once', async () => {
  const s = new SqliteRepository();
  const room: Room = {
    id: 'r',
    name: 'x',
    kind: 'personal',
    ownerId: 'u',
    platform: 'web',
    accountId: 'a',
    characterId: 'heesu',
    revision: 1,
    segment: 's',
    rating: 0,
    policyVersion: 1,
  };
  s.put('rooms', room);
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const service = new Schedules(s, 100);
  const input = {
    roomId: 'r',
    dueAt: 200,
    timezone: 'UTC',
    text: 'reminder',
    kind: 'reminder' as const,
    consent: true,
    quietStart: '00:00',
    quietEnd: '00:00',
  };
  const a = service.create('u', input, 100),
    b = service.create('u', { ...input, dueAt: 201 }, 100);
  service.cancel('u', a.id);
  let calls = 0;
  await service.tick(300, async (_s, allowed) => {
    assert.ok(allowed());
    calls++;
  });
  await service.tick(300, async () => {
    calls++;
  });
  assert.equal(calls, 1);
  assert.equal(s.get<{ id: string; status: string }>('schedules', b.id)?.status, 'sent');
  const c = service.create('u', { ...input, dueAt: 400 }, 300);
  await new Schedules(s, 500).tick(500, async () => {
    calls++;
  });
  assert.equal(calls, 1);
  s.close();
});
test('C132 request identity deduplicates clicks, edits invalidate stale delivery and cancellation wins before send', async () => {
  const s = new SqliteRepository();
  s.put('rooms', { id: 'r', kind: 'personal', ownerId: 'u', platform: 'web' });
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const service = new Schedules(s, 100),
    input = {
      roomId: 'r',
      dueAt: 200,
      timezone: 'UTC',
      text: 'one',
      kind: 'reminder' as const,
      consent: true,
      quietStart: '00:00',
      quietEnd: '00:00',
      requestId: 'request-one',
    };
  try {
    const first = service.create('u', input, 100);
    assert.equal(service.create('u', input, 100).id, first.id);
    assert.equal(s.list('schedules').length, 1);
    assert.throws(() => service.create('u', { ...input, text: 'changed' }, 100));
    assert.throws(() => service.update('other', first.id, input, 100));
    const updated = service.update('u', first.id, { ...input, dueAt: 250 }, 100);
    assert.equal(updated.revision, 2);
    assert.equal(service.allowed(first, 250), false);
    await service.tick(250, async (item, allowed) => {
      service.cancel('u', item.id);
      assert.equal(allowed(), false);
    });
    assert.equal(s.get<Schedule>('schedules', first.id)?.status, 'cancelled');
  } finally {
    s.close();
  }
});
