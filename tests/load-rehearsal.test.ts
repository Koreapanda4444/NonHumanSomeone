import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoadRehearsal } from '../scripts/load-rehearsal.js';
test('C181 three native paths across ten rooms compare 200 expected inputs against receiver deliveries under duplicates delay provider and network faults', async () => {
  const harness = await createLoadRehearsal();
  try {
    const result = await harness.run(0);
    assert.equal(result.uniqueInputs, 200);
    assert.equal(result.receiverResponses, 198);
    assert.equal(result.confirmedResponses, 197);
    assert.equal(result.providerCalls, 200);
    assert.equal(result.duplicateDeliveries + result.orderViolations + result.crossDeliveries, 0);
    assert.equal(result.duplicateRequests, 30);
    assert.equal(harness.engine.progress.listenerCount, 0);
    assert.equal(harness.store.list('rooms').length, 0);
  } finally {
    await harness.close();
  }
});

test('C181a reused HTTP pools keep per-room input acceptance order while ten rooms execute concurrently', async () => {
  const harness = await createLoadRehearsal();
  try {
    for (let batch = 1; batch <= 3; batch++) {
      const result = await harness.run(batch);
      assert.equal(result.receiverResponses, 198);
      assert.equal(result.orderViolations, 0);
    }
  } finally {
    await harness.close();
  }
});
