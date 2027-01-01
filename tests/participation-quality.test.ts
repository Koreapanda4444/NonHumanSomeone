import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateParticipation } from '../scripts/evaluate-participation.js';
test('C179 identical continuous multi-human dialogue across five modes measures frequency, reasons, calls and actual local latency', async () => {
  const result = await evaluateParticipation();
  assert.equal(result.results.length, 5);
  assert.deepEqual(
    result.results.map((r) => r.mode),
    ['OFF', 'MENTION', 'CONVERSATION', 'AUTO', 'ALWAYS'],
  );
  for (const row of result.results) {
    assert.equal(row.inputs, 11);
    assert.equal(
      row.omissions +
        row.unexpected +
        row.nameDirectCalls +
        row.blockedSends +
        row.duplicateSends +
        row.forbiddenInterventions,
      0,
    );
    assert.equal(row.sends, row.modelCalls);
    for (const observation of row.observations)
      assert.ok(Number.isFinite(observation.elapsedMs) && observation.elapsedMs >= 0);
  }
});
