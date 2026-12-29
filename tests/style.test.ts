import test from 'node:test';
import assert from 'node:assert/strict';
import { instructions, composeStyle } from '../packages/core/src/style.js';
import { heesu } from '../characters/heesu.js';
import { MockProvider } from '../packages/providers/src/mock.js';
test('C15 explicit address speech length and age relation change the same mock answer independently', async () => {
  const p = new MockProvider();
  const ask = async (o: Parameters<typeof composeStyle>[1]) =>
    (
      await p.generate({
        system: instructions(heesu, o),
        messages: [{ role: 'user', content: '안녕' }],
        maxTokens: 700,
      })
    ).text;
  const a = await ask({ length: 'short' }),
    b = await ask({ address: '테스터', speech: 'polite', length: 'rich' });
  assert.ok(b.length > a.length);
  assert.match(b, /테스터/);
  assert.match(b, /받았어요/);
  assert.equal(composeStyle(heesu, { relation: 'down' }).relation, 'down');
  assert.throws(() => composeStyle(heesu, { length: 'bad' as never }));
});
