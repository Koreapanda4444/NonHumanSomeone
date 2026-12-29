import { dirname } from 'node:path';
import { acquireDataLock } from '../../server/src/data-lock.js';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { SqliteRepository } from '../../../packages/storage/src/index.js';
import { GovernedProvider } from '../../../packages/providers/src/governance.js';
import { createProvider } from '../../../packages/providers/src/index.js';
import { loadConfig } from '../../server/src/config.js';
import { Engine } from '../../../packages/core/src/engine.js';
import { incomingSchema } from '../../../packages/core/src/types.js';
const database = process.env.NHS_CONSOLE_DB ?? '.data/console.sqlite';
const release = await acquireDataLock(dirname(database));
const config = loadConfig();
const store = new SqliteRepository(database);
store.put('settings', { id: 'generation', maxTokens: config.MAX_TOKENS });
store.put('settings', {
  id: 'default-style',
  value: { length: config.REPLY_STYLE, relation: config.AGE_RELATION },
});
const engine = new Engine(
  store,
  new GovernedProvider(createProvider(config), store, config.DAILY_CALLS),
  undefined,
  { historyLimit: config.HISTORY_LIMIT, ttlDays: config.MEMORY_TTL_DAYS },
);
const input = createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: process.stdin.isTTY,
});
console.log('Non-Human Someone · 희수 · 공급자:', engine.provider.name, '(/quit 종료)');
for await (const text of input) {
  if (text === '/quit') break;
  if (!text.trim()) continue;
  await engine.receive(
    incomingSchema.parse({
      platform: 'web',
      accountId: 'console',
      roomId: 'console',
      senderId: 'local',
      eventId: randomUUID(),
      occurredAt: Date.now(),
      text,
    }),
    async (reply) => {
      console.log(reply);
    },
  );
}
input.close();
await engine.inbox.queue.drain();
store.close();
await release();
