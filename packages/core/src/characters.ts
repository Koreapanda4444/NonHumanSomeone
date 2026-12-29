import {z} from 'zod';import type {Repository} from './ports.js';
const score=z.number().int().min(0).max(100);
export const characterSchema=z.object({
 id:z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),name:z.string().min(1).max(80),background:z.string().max(4000),interests:z.array(z.string().max(80)).max(30),conflicts:z.array(z.string().max(200)).max(30),
 traits:z.object({energy:score,playfulness:score,empathy:score,curiosity:score,initiative:score,expression:score}).strict(),
 style:z.object({speech:z.enum(['casual','polite','mixed']),length:z.enum(['short','normal','rich']),emoji:score,address:z.string().max(40),relation:z.enum(['up','same','down'])}).strict(),
 rating:z.union([z.literal(0),z.literal(12),z.literal(15),z.literal(17)]).default(0),examples:z.array(z.object({user:z.string().max(1000),assistant:z.string().max(1000)})).max(20)
}).strict();
export type Character=z.infer<typeof characterSchema>;
export interface CharacterRecord extends Character {revision:number;active:boolean;}
export class CharacterCatalog {
 constructor(readonly store:Repository){}
 create(value:unknown){const c=characterSchema.parse(value);if(this.store.get('characters',c.id))throw Error('Duplicate character ID');const record:CharacterRecord={...c,revision:1,active:true};this.store.put('characters',record);this.store.put('character_revisions',{...record,id:c.id+':1',characterId:c.id});return record;}
 get(id:string){const c=this.store.get<CharacterRecord>('characters',id);if(!c)throw Error('Character not found');return c;}
}
