import type {Repository} from './ports.js';
export interface Progress {id:string;sequence:number;roomId:string;turnId:string;status:string;at:number;}
export class ProgressEvents {
 private listeners=new Set<(event:Progress)=>void>();constructor(private store:Repository){}
 publish(event:Omit<Progress,'id'|'sequence'>){const item=this.store.transaction(()=>{const key='progress-sequence';const sequence=(this.store.get<{id:string;value:number}>('settings',key)?.value??0)+1;this.store.put('settings',{id:key,value:sequence});const p={...event,id:'progress:'+sequence,sequence};this.store.put('audit',p);return p;});for(const f of this.listeners)f(item);return item;}
 since(roomId:string,sequence:number){return this.store.list<Progress>('audit').filter(e=>e.roomId===roomId&&e.sequence>sequence).sort((a,b)=>a.sequence-b.sequence);}
 subscribe(fn:(event:Progress)=>void){this.listeners.add(fn);return ()=>{this.listeners.delete(fn);};}
}
