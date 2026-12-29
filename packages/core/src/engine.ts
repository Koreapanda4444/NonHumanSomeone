import {eventKey,roomKey,systemClock,type Clock,type IncomingEvent,type Message,type TextProvider} from './types.js';
import type {Repository,Room} from './ports.js';import {instructions,type Style} from './style.js';import {CharacterCatalog} from './characters.js';import {heesu} from '../../../characters/heesu.js';import {Outbox} from './outbox.js';import {Inbox} from './inbox.js';
export interface Turn extends Message {sequence:number;status:'queued'|'generating'|'checking'|'sent'|'failed'|'cancelled'|'unknown';sourceEventId:string;reasonCode?:string;}
export class Engine {
 readonly inbox:Inbox; readonly outbox:Outbox;
 constructor(readonly store:Repository,readonly provider:TextProvider,readonly clock:Clock=systemClock){if(!store.get('characters','heesu'))new CharacterCatalog(store).create(heesu);this.inbox=new Inbox(store);this.outbox=new Outbox(store);}
 roomFor(e:IncomingEvent):Room{
  const id=e.platform==='web'?e.roomId:roomKey(e);let room=this.store.get<Room>('rooms',id);
  if(!room){room={id,name:'새 대화',kind:e.direct?'personal':'group',ownerId:e.senderId,platform:e.platform,accountId:e.accountId,characterId:'heesu',revision:1,segment:'initial',rating:0,policyVersion:1};this.store.put('rooms',room);this.store.put('members',{id:JSON.stringify([id,e.senderId]),roomId:id,userId:e.senderId,role:'owner'});}
  return room;
 }
 async receive(e:IncomingEvent,send:(text:string)=>Promise<void>=async()=>{}):Promise<Turn|undefined>{
  return this.inbox.receive(e,async record=>{
   const room=this.roomFor(e);const at=this.clock.now();const base={roomId:room.id,at,segment:room.segment,rating:0 as const,expiresAt:at+30*86400000,sourceEventId:record.id};
   const user:Turn={...base,id:record.id+':user',senderId:e.senderId,role:'user',text:e.text,sequence:record.sequence*2,status:'sent',...(e.replyTo?{replyTo:e.replyTo}:{})};this.store.put('turns',user);
   const history=this.store.list<Turn>('turns').filter(t=>t.roomId===room.id&&t.status==='sent'&&t.id!==user.id).slice(-20);
   let turn:Turn={...base,id:record.id+':assistant',senderId:room.characterId,role:'assistant',text:'',sequence:record.sequence*2+1,status:'generating'};this.store.put('turns',turn);
   try{
    const output=await this.provider.generate({system:instructions(new CharacterCatalog(this.store).get(room.characterId),this.store.get<{id:string;value:Partial<Style>}>('settings','room-style:'+room.id)?.value),messages:[...history.map(t=>({role:t.role,content:t.text,senderId:t.senderId})),{role:'user',content:e.text,senderId:e.senderId}],maxTokens:700});
    turn={...turn,text:output.text,status:'checking'};this.store.put('turns',turn);
    if(!turn.text.trim())throw Error('empty_response');
    this.store.transaction(()=>{this.store.put('turns',turn);this.outbox.enqueue({actionId:turn.id,sourceEventId:record.id,destination:{platform:e.platform,accountId:e.accountId,roomId:e.roomId,...(e.threadId?{threadId:e.threadId}:{})},kind:'text',payloadRef:turn.id,policyVersion:room.policyVersion},turn.text);});
    const delivered=await this.outbox.dispatch(turn.id,async action=>send(action.text));turn={...turn,status:delivered.status,reasonCode:delivered.reasonCode};
   }catch(error){const code=error instanceof Error&&['billing','authentication','daily_limit','invalid_response'].includes(error.message)?error.message:'generation_failed';turn={...turn,text:'',status:'failed',reasonCode:code};}
   this.store.put('turns',turn);return turn;
  });
 }
}
