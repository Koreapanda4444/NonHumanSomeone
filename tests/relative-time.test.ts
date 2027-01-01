import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRelativeTime, localCandidates } from '../packages/core/src/relative-time.js';
test('C130 relative Korean dates use actual utterance time and timezone; vague clocks and DST never schedule silently', () => {
  const at = Date.parse('2026-12-31T15:00:00Z'),
    exact = parseRelativeTime('내일 오후 3시 20분', at, 'Asia/Seoul');
  assert.equal(exact.dueAt, Date.parse('2027-01-02T06:20:00Z'));
  assert.equal(exact.needsConfirmation, true);
  assert.equal(parseRelativeTime('내일 아침', at, 'Asia/Seoul').dueAt, null);
  assert.ok(
    parseRelativeTime('다음 주 오후 3시', at, 'Asia/Seoul').reasons.includes('weekday_required'),
  );
  assert.ok(parseRelativeTime('내일 3시', at, 'Asia/Seoul').reasons.includes('meridiem_required'));
  assert.equal(
    parseRelativeTime('다음 주 월요일 오후 3시', at, 'Asia/Seoul').suggestedLocal,
    '2027-01-04T15:00',
  );
  assert.ok(
    parseRelativeTime('어제 오후 3시', at, 'Asia/Seoul').reasons.includes('past_or_present'),
  );
  assert.equal(localCandidates('2027-03-14T02:30', 'America/New_York').length, 0);
  assert.equal(localCandidates('2027-11-07T01:30', 'America/New_York').length, 2);
  assert.ok(
    parseRelativeTime(
      '2027-03-14 오전 2시 30분',
      Date.parse('2027-03-13T00:00Z'),
      'America/New_York',
    ).reasons.includes('nonexistent_local_time'),
  );
  assert.ok(
    parseRelativeTime(
      '2027-11-07 오전 1시 30분',
      Date.parse('2027-11-06T00:00Z'),
      'America/New_York',
    ).reasons.includes('ambiguous_local_time'),
  );
  assert.equal(parseRelativeTime('2027-02-30 오후 3시', at, 'Asia/Seoul').status, 'invalid');
});
