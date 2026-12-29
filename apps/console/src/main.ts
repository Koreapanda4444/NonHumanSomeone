import {createInterface} from 'node:readline/promises';import {randomUUID} from 'node:crypto';
import {SqliteRepository} from '../../../packages/storage/src/index.js';import {MockProvider} from '../../../packages/providers/src/mock.js';import {Engine} from '../../../packages/core/src/engine.js';import {incomingSchema} from '../../../packages/core/src/types.js';
const store=new SqliteRepository(process.env.NHS_CONSOLE_DB??'.data/console.sqlite');const engine=new Engine(store,new MockProvider());
const input=createInterface({input:process.stdin,output:process.stdout,terminal:process.stdin.isTTY});
console.log('Non-Human Someone · 희수 · 모의 공급자 (/quit 종료)');
for await(const text of input){if(text==='/quit')break;if(!text.trim())continue;await engine.receive(incomingSchema.parse({platform:'web',accountId:'console',roomId:'console',senderId:'local',eventId:randomUUID(),occurredAt:Date.now(),text}),async reply=>{console.log(reply);});}
input.close();await engine.inbox.queue.drain();store.close();
