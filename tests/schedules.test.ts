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
test('C133 per-topic explicit consent binds followup to exact room and character and never repeats without an answer', async () => {
  const s = new SqliteRepository(),
    room = {
      id: 'r',
      kind: 'personal',
      ownerId: 'u',
      platform: 'web',
      characterId: 'heesu',
      segment: 's',
    };
  s.put('rooms', room);
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const svc = new Schedules(s, 100),
    input = {
      roomId: 'r',
      dueAt: 200,
      timezone: 'UTC',
      text: '시험 어땠어?',
      topic: '시험',
      kind: 'followup' as const,
      consent: true,
      quietStart: '00:00',
      quietEnd: '00:00',
    };
  try {
    assert.equal(s.list('schedules').length, 0);
    assert.throws(() => svc.create('u', { ...input, consent: false }, 100));
    const a = svc.create('u', input, 100);
    assert.equal(a.followupConsent?.topic, '시험');
    s.put('rooms', { ...room, characterId: 'other' });
    assert.equal(svc.allowed(a, 200), false);
    s.put('rooms', room);
    let sent = 0;
    await svc.tick(200, async () => {
      sent++;
    });
    svc.create('u', { ...input, dueAt: 90000200 }, 200);
    await svc.tick(90000200, async () => {
      sent++;
    });
    assert.equal(sent, 1);
    assert.throws(() =>
      svc.create('u', { ...input, dueAt: 90000300, topicSourceId: 'someone-else' }, 90000200),
    );
    assert.equal(
      s.list<{ id: string; roomId: string }>('schedules').every((x) => x.roomId === 'r'),
      true,
    );
  } finally {
    s.close();
  }
});
test('C134 quiet crossing midnight, separate caps, concurrent claims and immediate persisted stop prevent bursts', async () => {
  const s = new SqliteRepository();
  s.put('rooms', {
    id: 'r',
    kind: 'personal',
    ownerId: 'u',
    platform: 'web',
    characterId: 'h',
    segment: 's',
  });
  s.put('members', { id: 'm', roomId: 'r', userId: 'u' });
  const noon = Date.parse('2027-01-01T12:00Z'),
    svc = new Schedules(s, noon - 100),
    input = {
      roomId: 'r',
      dueAt: noon,
      timezone: 'UTC',
      text: 'notice',
      kind: 'reminder' as const,
      consent: true,
      quietStart: '00:00',
      quietEnd: '00:00',
    };
  try {
    svc.setPolicy('u', { reminderDaily: 1, quietStart: '22:00', quietEnd: '08:00' });
    const a = svc.create('u', input, noon - 1);
    svc.create('u', input, noon - 1);
    let sent = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const pending = svc.tick(noon, async (_s, allowed) => {
      sent++;
      await gate;
      assert.equal(allowed(), false);
    });
    await svc.tick(noon, async () => {
      sent++;
    });
    assert.equal(sent, 1);
    svc.setPolicy('u', { stopped: true });
    release();
    await pending;
    assert.equal(s.get<Schedule>('schedules', a.id)?.status, 'cancelled');
    assert.equal(svc.policy('u').stopped, true);
    svc.setPolicy('u', {});
    const late = svc.create('u', { ...input, dueAt: noon + 100 }, noon);
    svc.setPolicy('u', { quietStart: '22:00', quietEnd: '08:00', quietReminders: true });
    assert.equal(svc.allowed(late, Date.parse('2027-01-01T23:00Z')), false);
    const restarted = new Schedules(s, noon + 1000);
    await restarted.tick(noon + 1000, async () => {
      sent++;
    });
    assert.equal(sent, 1);
  } finally {
    s.close();
  }
});
