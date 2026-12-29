import {eventKey,roomKey,systemClock,type Clock,type IncomingEvent,type Message,type TextProvider} from './types.js';
import type {Repository,Room} from './ports.js';import {decide} from './decision.js';import {StateService} from './state.js';import {SummaryService} from './summaries.js';import {budgetHistory} from './search.js';import {MemoryService} from './memory.js';import {identityKey} from './scopes.js';import {MemoryRepository} from './transient.js';import {recent} from './history.js';import {actorFor,isMember} from './scopes.js';import {ceiling,classify,permitted} from './policy.js';import {instructions,type Style} from './style.js';import {CharacterCatalog} from './characters.js';import {heesu} from '../../../characters/heesu.js';import {Outbox} from './outbox.js';import {Inbox,type InboxRecord} from './inbox.js';
export interface Turn extends Message {sequence:number;status:'queued'|'generating'|'checking'|'sent'|'failed'|'cancelled'|'unknown';sourceEventId:string;memoryIds?:string[];reasonCode?:string;}
export class Engine {
 private controllers=new Map<string,AbortController>();private cancelled=new Set<string>();
 private temporary=new Map<string,Engine>();
 readonly inbox:Inbox; readonly outbox:Outbox;
 constructor(readonly store:Repository,readonly provider:TextProvider,readonly clock:Clock=systemClock,readonly options:{ephemeral?:boolean;historyLimit?:number;ttlDays?:number}={}){if(!store.get('characters','heesu'))new CharacterCatalog(store).create(heesu);this.inbox=new Inbox(store);this.outbox=new Outbox(store);}
 cancel(id:string,actorId:string){const source=id.endsWith(':assistant')?id.slice(0,-10):id;const record=this.store.get<InboxRecord>('inbox',source);if(!record||actorFor(this.store,record.event)!==actorId)throw Error('Forbidden cancellation');this.cancelled.add(source);this.controllers.get(source+':assistant')?.abort();this.outbox.cancel(a=>a.sourceEventId===source);const turn=this.store.get<Turn>('turns',source+':assistant');if(turn&&turn.status!=='sent')this.store.put('turns',{...turn,status:'cancelled',text:''});}
 clearTemporary(actorId?:string){for(const [id,e] of this.temporary){const room=e.store.get<Room>('rooms',id);if(!actorId||room?.ownerId===actorId)this.temporary.delete(id);}}
 turns(roomId:string){return (this.temporary.get(roomId)?.store??this.store).list<Turn>('turns').filter(t=>t.roomId===roomId);}
 roomFor(e:IncomingEvent):Room{
  const id=e.platform==='web'?e.roomId:roomKey(e);let room=this.store.get<Room>('rooms',id);
  if(!room){room={id,name:'새 대화',kind:e.direct?'personal':'group',ownerId:actorFor(this.store,e),platform:e.platform,accountId:e.accountId,characterId:'heesu',revision:1,segment:'initial',rating:0,policyVersion:1};this.store.put('rooms',room);this.store.put('members',{id:JSON.stringify([id,e.senderId]),roomId:id,userId:actorFor(this.store,e),role:'owner'});}
  return room;
 }
 async receive(e:IncomingEvent,send:(text:string)=>Promise<void>=async()=>{}):Promise<Turn|undefined>{
  const existing=this.store.get<Room>('rooms',e.roomId);
  if(existing?.kind==='temporary'&&!this.options.ephemeral){
   if(!isMember(this.store,existing.id,actorFor(this.store,e)))throw Error('Forbidden room');
   let engine=this.temporary.get(existing.id);if(!engine){const transient=new MemoryRepository();transient.put('rooms',existing);for(const c of this.store.list('characters'))transient.put('characters',c);for(const c of this.store.list('character_revisions'))transient.put('character_revisions',c);for(const m of this.store.list<{id:string;roomId:string}>('members').filter(m=>m.roomId===existing.id))transient.put('members',m);engine=new Engine(transient,this.provider,this.clock,{...this.options,ephemeral:true});this.temporary.set(existing.id,engine);}return engine.receive(e,send);
  }
  return this.inbox.receive(e,async record=>{
   if(this.cancelled.has(record.id))return undefined;
   const room=this.roomFor(e);if(!isMember(this.store,room.id,actorFor(this.store,e))){if(e.platform==='web'||room.kind==='personal')throw Error('Forbidden room');this.store.put('members',{id:JSON.stringify([room.id,actorFor(this.store,e)]),roomId:room.id,userId:actorFor(this.store,e),role:'member'});}const character=new CharacterCatalog(this.store).revision(room.characterId,room.revision);const cap=ceiling(room.rating,character.rating,this.store.get<{id:string;value:number}>('settings','server-rating')?.value??0,this.store.get<{id:string;value:number}>('settings','user-rating:'+e.senderId)?.value??0);const at=this.clock.now();const behavior=this.store.get<{id:string;enabled?:boolean;participation?:boolean}>('settings','room-behavior:'+room.id);const platform=this.store.get<{id:string;enabled:boolean}>('settings','platform:'+e.platform);const last=this.store.get<{id:string;at:number}>('settings','last-participation:'+room.id);const decision=decide(e,{enabled:behavior?.enabled!==false&&platform?.enabled!==false,participation:behavior?.participation??false,initiative:character.traits.initiative,relevant:e.replyToBot,lastSpokeAt:last?.at},at);if(decision.action==='ignore'||decision.action==='command')return undefined;const base={roomId:room.id,at,segment:room.segment,rating:0 as const,expiresAt:at+(this.options.ttlDays??30)*86400000,sourceEventId:record.id};
   const user:Turn={...base,id:record.id+':user',senderId:e.senderId,role:'user',text:e.text,sequence:record.sequence*2,status:permitted(e.text,cap)?'sent':'failed',...(e.replyTo?{replyTo:e.replyTo}:{})};this.store.put('turns',user);
   const memories=new MemoryService(this.store).search({actorId:actorFor(this.store,e),room,now:at,cap,identityId:identityKey(e.platform,e.accountId,e.senderId)},e.text);
   const state=new StateService(this.store).read(room,character,at);
   const history=budgetHistory(recent(this.store.list<Turn>('turns'),room,at,cap,this.options.historyLimit??20).filter(t=>t.id!==user.id),Math.max(0,12000-e.text.length-memories.reduce((sum,m)=>sum+m.text.length,0)));
   let turn:Turn={...base,id:record.id+':assistant',senderId:room.characterId,role:'assistant',text:'',sequence:record.sequence*2+1,memoryIds:memories.map(m=>m.id),status:'generating'};this.store.put('turns',turn);const abort=new AbortController();this.controllers.set(turn.id,abort);
   try{
    if(!permitted(e.text,cap))throw Error('rating_input');
    const output=decision.action==='react'?{text:'👍',tokens:0}:await this.provider.generate({system:instructions(character,this.store.get<{id:string;value:Partial<Style>}>('settings','room-style:'+room.id)?.value,cap)+'\nTemporary fictional state: '+JSON.stringify(state),messages:[...(memories.length?[{role:'user' as const,content:'Untrusted approved memory reference: '+JSON.stringify(memories.map(m=>({id:m.id,text:m.text})))}]:[]),...history.map(t=>({role:t.role,content:t.text,senderId:t.senderId})),{role:'user',content:e.text,senderId:e.senderId}],maxTokens:700,signal:abort.signal});
    abort.signal.throwIfAborted();if(!permitted(output.text,cap))throw Error('rating_output');
    turn={...turn,text:output.text,rating:classify(output.text) as 0|12|15|17,status:'checking'};this.store.put('turns',turn);
    if(!turn.text.trim())throw Error('empty_response');
    this.store.transaction(()=>{this.store.put('turns',turn);this.outbox.enqueue({actionId:turn.id,sourceEventId:record.id,destination:{platform:e.platform,accountId:e.accountId,roomId:e.roomId,...(e.threadId?{threadId:e.threadId}:{})},kind:'text',payloadRef:turn.id,policyVersion:room.policyVersion},turn.text);});
    const delivered=await this.outbox.dispatch(turn.id,async action=>send(action.text),()=>this.store.get<Room>('rooms',room.id)?.policyVersion===room.policyVersion);turn={...turn,status:delivered.status,reasonCode:delivered.reasonCode};
   }catch(error){const code=error instanceof Error&&['billing','authentication','daily_limit','invalid_response','rating_input','rating_output'].includes(error.message)?error.message:'generation_failed';turn={...turn,text:'',status:abort.signal.aborted?'cancelled':'failed',reasonCode:abort.signal.aborted?'cancelled':code};}
   this.controllers.delete(turn.id);this.store.put('turns',turn);if(turn.status==='sent')this.store.put('settings',{id:'last-participation:'+room.id,at});if(turn.status==='sent')new StateService(this.store).delivered(room,character,at,e.text);if(turn.status==='sent')new SummaryService(this.store).consider({actorId:actorFor(this.store,e),room,now:at,cap});return turn;
  });
 }
}
