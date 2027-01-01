import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { Pricebook } from '../packages/core/src/pricing.js';
import {
  UsageLedger,
  tokenUsage,
  usageTotals,
  type UsageRecord,
} from '../packages/core/src/usage.js';
test('C149 versioned rates preserve past call prices zero and unknown independently across currencies and month boundaries', () => {
  const s = new SqliteRepository();
  let at = Date.parse('2026-12-31T14:59:00Z');
  const book = new Pricebook(s, () => at),
    ledger = new UsageLedger(s, () => at),
    rate = {
      provider: 'test',
      model: 'model',
      task: 'text',
      currency: 'USD',
      effectiveAt: at,
      inputPerMillion: 1,
      outputPerMillion: 2,
    };
  try {
    const oldPrice = book.add(rate),
      old = ledger.reserve(
        { provider: 'test', model: 'model', task: 'text' },
        tokenUsage(1000000, 500000, 1500000),
      );
    assert.equal(book.estimate(old).amount, 2);
    at += 120000;
    const changed = book.add({
      ...rate,
      effectiveAt: rate.effectiveAt,
      inputPerMillion: 5,
      currency: 'KRW',
    });
    const current = ledger.reserve(
      { provider: 'test', model: 'model', task: 'text' },
      tokenUsage(1000000, 500000, 1500000),
    );
    assert.equal(book.estimate(old).priceVersionId, oldPrice.id);
    assert.equal(book.estimate(old).currency, 'USD');
    assert.equal(book.estimate(current).priceVersionId, changed.id);
    assert.equal(book.estimate(current).amount, 6);
    const unknown = ledger.reserve(
      { provider: 'test', model: 'missing', task: 'text' },
      tokenUsage(0, 0, 0),
    );
    assert.equal(book.estimate(unknown).amount, null);
    book.add({ ...rate, model: 'missing', inputPerMillion: 0, outputPerMillion: 0 });
    assert.equal(book.estimate(unknown).amount, null);
    const zero = ledger.reserve(
      { provider: 'test', model: 'missing', task: 'text' },
      tokenUsage(0, 0, 0),
    );
    assert.equal(book.estimate(zero).amount, 0);
    const missing = ledger.reserve({ provider: 'test', model: 'model', task: 'text' });
    assert.equal(book.estimate(missing).reason, 'usage_unreported');
    assert.equal(book.aggregate([old, current, missing]).total, null);
    assert.deepEqual(book.aggregate([old, current]).knownByCurrency, { USD: 2, KRW: 6 });
    const groups = book.groups([old, current], 'Asia/Seoul', 'month');
    assert.deepEqual(
      groups.map((g) => g.period),
      ['2026-12', '2027-01'],
    );
    assert.equal(usageTotals(groups[0]!.rows).totalTokens, 1500000);
    assert.throws(() => book.add({ ...rate, apiKey: 'must-not-be-stored' }));
  } finally {
    s.close();
  }
});
test('C149 failed and cancelled calls retain measurable image or audio costs while missing usage never becomes free', () => {
  const s = new SqliteRepository(),
    book = new Pricebook(s, () => 100),
    ledger = new UsageLedger(s, () => 100);
  try {
    book.add({
      provider: 'test',
      model: 'image',
      task: 'image',
      currency: 'USD',
      effectiveAt: 100,
      perImage: 0.25,
    });
    book.add({
      provider: 'test',
      model: 'voice',
      task: 'tts',
      currency: 'USD',
      effectiveAt: 100,
      perAudioSecond: 0.01,
    });
    const image = ledger.reserve(
      { provider: 'test:image', providerId: 'test', model: 'image', task: 'image' },
      { images: 1, source: 'measured' },
    );
    ledger.finish(image.id, 'cancelled');
    assert.equal(book.estimate(s.get<UsageRecord>('usage', image.id)!).amount, 0.25);
    const voice = ledger.reserve({
      provider: 'test:tts',
      providerId: 'test',
      model: 'voice',
      task: 'tts',
    });
    ledger.finish(voice.id, 'failed');
    assert.equal(book.estimate(s.get<UsageRecord>('usage', voice.id)!).amount, null);
  } finally {
    s.close();
  }
});
