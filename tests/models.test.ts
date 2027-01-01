import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { ModelCatalog, modelEntrySchema } from '../packages/core/src/models.js';
import { MockProvider } from '../packages/providers/src/mock.js';
test('C144 task capabilities and actual runtime provider settings remain separate and unsupported combinations fail before dispatch', () => {
  const s = new SqliteRepository(),
    catalog = new ModelCatalog(s);
  try {
    catalog.syncText(new MockProvider());
    assert.equal(catalog.require('runtime-text', 'text').modelId, 'mock');
    assert.throws(() => catalog.require('runtime-text', 'image'), /support/);
    const image = {
      id: 'portrait',
      provider: 'openai',
      modelId: 'synthetic-image',
      family: 'image',
      tasks: ['image'],
    };
    catalog.put(image);
    assert.equal(catalog.require('portrait', 'image').vision, false);
    assert.throws(() => catalog.require('portrait', 'classification'));
    assert.throws(() => catalog.put({ ...image, tasks: ['image', 'summary'] }));
    assert.throws(() => catalog.put({ ...image, apiKey: 'must-not-be-stored' }));
    assert.throws(() => catalog.put({ ...image, id: 'runtime-text' }));
    assert.throws(() => catalog.put({ ...image, provider: 'openai-compatible' }));
    catalog.put({ ...image, enabled: false });
    assert.throws(() => catalog.require('portrait', 'image'));
    for (const task of ['stt', 'tts', 'embedding']) {
      const family = task === 'embedding' ? 'embedding' : 'speech';
      assert.equal(
        modelEntrySchema.parse({
          id: 'task-' + task,
          provider: task === 'embedding' ? 'ollama' : 'openai',
          modelId: 'synthetic',
          family,
          tasks: [task],
        }).tasks[0],
        task,
      );
    }
  } finally {
    s.close();
  }
});
