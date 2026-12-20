export const STUDY='boomerang-17';


// Use separate event keys so a reload or a second tab cannot replace an outbox.
// Only explicit marks and edits survive an extended offline period unbounded.
// Background data are expendable. Unacknowledged marks can also be exported.
export function mailbox(storage,send,notify=()=>{},study=STUDY) {
  const PREFIX='fluoddity.'+study+'.pending.';
  const pending=new Map();
  let busy=false, durable=!!storage, missed=0, background=0;
  const state=()=>({pending:pending.size,busy,durable,missed});
  const changed=()=>notify(state());
  try{
    for(let i=0;i<(storage?.length||0);i++){
      const k=storage.key(i);
      if(!k?.startsWith(PREFIX))continue;
      let e;
      try{e=JSON.parse(storage.getItem(k));}
      catch{continue;} // One damaged entry must not hide later feedback.
      if(e?.study!==study || k!==PREFIX+e.eventId || !/^[0-9a-f]{32}$/.test(e.sid))continue;
      pending.set(e.eventId,e);
      if(e.type==='morph-pass')background++;
    }
  }catch{durable=false;}
  async function flush(){
    if(busy || !send || !pending.size)return;
    busy=true;changed();
    try{
      while(pending.size){
        const [key,e]=pending.entries().next().value;
        if(!await send(e))break;
        pending.delete(key);
        if(e.type==='morph-pass')background--;
        try{storage?.removeItem(PREFIX+key);}catch{durable=false;}
      }
    }catch{ /* A network failure leaves this event queued. */ }
    finally{busy=false;changed();}
  }
  function add(event){
    if(!send)return;
    if(pending.has(event.eventId))return;
    if(event.type==='morph-pass'){
      if(background>=64){missed++;changed();return;}
      background++;
    }
    pending.set(event.eventId,event);
    try{storage?.setItem(PREFIX+event.eventId,JSON.stringify(event));}catch{durable=false;}
    changed();
    void flush();
  }
  return {add,flush,state,snapshot:()=>Array.from(pending.values())};
}

// Allow a little reaction time on a turnaround. Store the raw leg and step
// alongside this suggested attribution, even for highlights.
export function attribute(current,previous) {
  return current.leg>1 && current.block<=5 && previous?.leg===current.leg-1 ? previous : current;
}
