import {eventKey,roomKey,systemClock,type Clock,type IncomingEvent,type Message,type TextProvider} from './types.js';
import type {Repository,Room} from './ports.js';import {Inbox} from './inbox.js';
export interface Turn extends Message {sequence:number;status:'queued'|'generating'|'checking'|'sent'|'failed'|'cancelled'|'unknown';sourceEventId:string;reasonCode?:string;}
export class Engine {
 readonly inbox:Inbox;
 constructor(readonly store:Repository,readonly provider:TextProvider,readonly clock:Clock=systemClock){this.inbox=new Inbox(store);}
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
    const output=await this.provider.generate({system:'You are 희수, a fictional AI character. Reply in friendly Korean.',messages:[...history.map(t=>({role:t.role,content:t.text,senderId:t.senderId})),{role:'user',content:e.text,senderId:e.senderId}],maxTokens:700});
    turn={...turn,text:output.text,status:'checking'};this.store.put('turns',turn);
    if(!turn.text.trim())throw Error('empty_response');await send(turn.text);turn={...turn,status:'sent'};
   }catch{turn={...turn,text:'',status:'failed',reasonCode:'generation_or_delivery_failed'};}
   this.store.put('turns',turn);return turn;
  });
 }
}
