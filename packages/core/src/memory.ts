import {searchMemories} from './search.js';import {randomUUID} from 'node:crypto';import {z} from 'zod';import type {Repository} from './ports.js';import type {Turn} from './engine.js';import {canRead,scopeFor,type ReadContext,type ScopedRecord} from './scopes.js';import {classify,permitted} from './policy.js';
export interface Memory extends ScopedRecord {text:string;sourceIds:string[];createdAt:number;pinned:boolean;kind:'fact'|'inference'|'episode';keywords:string[];replacedBy?:string;}
export class MemoryService {
 constructor(readonly store:Repository){}
 propose(context:ReadContext,text:string,sourceIds:string[],explicit=false,keywords:string[]=[]){
  z.string().min(1).max(4000).parse(text);z.array(z.string()).min(1).max(50).parse(sourceIds);
  if(context.room.kind==='temporary')throw Error('Temporary conversations do not create memories');
  if(!permitted(text,context.cap))throw Error('Memory exceeds content ceiling');
  for(const id of sourceIds){const source=this.store.get<Turn>('turns',id);if(!source||source.roomId!==context.room.id||source.segment!==context.room.segment||source.deleted||source.expiresAt<=context.now||source.status!=='sent')throw Error('Invalid memory source');}
  const memory:Memory={id:randomUUID(),ownerId:context.actorId,scopeId:scopeFor(context.room),characterId:context.room.characterId,rating:classify(text) as 0|12|15|17,expiresAt:context.now+90*86400000,status:explicit?'approved':'candidate',text,sourceIds:[...new Set(sourceIds)],createdAt:context.now,pinned:false,kind:explicit?'fact':'inference',keywords};
  this.store.transaction(()=>{this.store.put('memories',memory);for(const id of memory.sourceIds)this.store.put('memory_sources',{id:memory.id+':'+id,memoryId:memory.id,turnId:id});});return memory;
 }
 approve(actorId:string,id:string){const m=this.owned(actorId,id);if(m.status!=='candidate')throw Error('Memory is not a candidate');const updated={...m,status:'approved'};this.store.put('memories',updated);return updated;}
 owned(actorId:string,id:string){const m=this.store.get<Memory>('memories',id);if(!m||m.ownerId!==actorId)throw Error('Forbidden memory');return m;}
 search(context:ReadContext,query:string,budget=5000){return searchMemories(this.readable(context),query,budget);}
 readable(context:ReadContext){return [...this.store.list<Memory>('memories'),...this.store.list<Memory>('summaries')].filter(m=>canRead(this.store,m,context));}
}
