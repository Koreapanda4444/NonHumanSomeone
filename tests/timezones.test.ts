import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Timezones, localParts, timezoneSchema } from '../packages/core/src/timezones.js';
test('C129 user/server zones remain independent and UTC instants render correctly through midnight and DST', () => {
  const store = new SqliteRepository(),
    zones = new Timezones(store);
  try {
    zones.setServer('UTC');
    zones.setActor('a', 'Asia/Seoul');
    zones.setActor('b', 'America/New_York');
    const instant = Date.parse('2026-12-31T15:00:00Z');
    assert.equal(localParts(instant, zones.forActor('a').timezone).day, '01');
    assert.equal(localParts(instant, zones.forActor('a').timezone).year, '2027');
    assert.equal(localParts(instant, zones.forActor('b').timezone).hour, '10');
    assert.equal(localParts(Date.parse('2027-03-14T06:59:00Z'), 'America/New_York').hour, '01');
    assert.equal(localParts(Date.parse('2027-03-14T07:00:00Z'), 'America/New_York').hour, '03');
    assert.equal(localParts(Date.parse('2027-11-07T05:30:00Z'), 'America/New_York').hour, '01');
    assert.equal(localParts(Date.parse('2027-11-07T06:30:00Z'), 'America/New_York').hour, '01');
    assert.equal(zones.setActor('a', null).source, 'server');
    assert.equal(zones.forActor('b').timezone, 'America/New_York');
    assert.equal(timezoneSchema.safeParse('Invalid/Timezone').success, false);
  } finally {
    store.close();
  }
});
