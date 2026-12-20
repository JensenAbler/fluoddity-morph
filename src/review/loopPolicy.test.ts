import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const p='./loopPolicy.js', m='./loopEvents.js', r='./risk.js';
const {Pilot,A,B,WARM,LENGTH,choose}=await import(p);
const {mailbox,attribute,STUDY}=await import(m);
const {risk}=await import(r);
const {ancestors,children}=JSON.parse(readFileSync(new URL('./undertow.json',import.meta.url),'utf8'));
const docs={...ancestors};
for(const item of children)docs[item.name]=item.doc;

test('Continuous loop holds the seed only at the beginning, hits exact endpoints, keeps bounded history',()=>{
  const original=JSON.stringify(docs);
  const pilot=new Pilot(docs);
  const routes=new Set();
  for(let k=0;k<WARM+40*LENGTH;k+=14){
    const next=pilot.next(),c=next.doc.configs[0];
    assert.equal(c.misc.cohorts,1);
    assert.equal(c.sensor.mutation_scale,0);
    assert.equal(next.doc.world.boundary_conditions,1);
    assert.ok(c.rule.every(Number.isFinite));
    if(k<WARM){
      assert.equal(next.leg,0);assert.equal(next.doc,docs[A]);
    }else{
      routes.add(next.route);
      assert.equal(next.leg,Math.floor((k-WARM)/LENGTH)+1);
      assert.equal(next.block,1+((k-WARM)%LENGTH)/14);
      assert.equal(next.line,next.leg%2?A:B);
      assert.equal(next.name,next.leg%2?B:A);
      if(next.block===36)assert.equal(next.doc,docs[next.name]);
      assert.ok(!next.via||next.via!=='Mulberry');
      assert.ok(next.amount>=0 && next.amount<=next.peak);
      assert.ok(Number.isFinite(next.alarm));
    }
    const x=20*((k/14)%2);
    pilot.observe(new Float32Array([x,0,x+1,2]),k+14);
    assert.ok(pilot.trace.rows.length<=36 && pilot.memory.length<=6);
  }
  assert.ok(routes.size>=6);
  assert.equal(JSON.stringify(docs),original);
  assert.throws(()=>pilot.observe([],14));
});
test('A repeated stall bends an active detour back toward direct, without touching timing',()=>{
  const pilots=[new Pilot(docs),new Pilot(docs)];
  for(let k=0;k<WARM+2*LENGTH+14*18;k+=14){
    for(const [i,engine] of pilots.entries()){
      engine.next();
      const x=i===1&&k>=WARM+2*LENGTH?0:22*((k/14)%2);
      engine.observe(new Float32Array([x,0,x+1,2]),k+14);
    }
  }
  const [good,slow]=pilots.map(engine=>engine.next());
  assert.equal(good.route,slow.route);assert.ok(good.via);
  assert.equal(good.block,slow.block);assert.equal(good.leg,slow.leg);
  assert.ok(slow.guard && slow.amount<good.amount*.5);
  assert.ok(slow.alarm>good.alarm);
  assert.equal(risk([],0),0);
});
test('No failed path reintroduced during long-run planning',()=>{
  const seen:Record<string,unknown>[]=[];
  for(let i=1;i<=1000;i++){
    const choice:{via:string|null,merit:number}=choose(i,seen);
    assert.ok(!choice.via || ['Glass Comet','Iris Choir','Slipstream'].includes(choice.via));
    assert.ok(choice.merit>0 && choice.merit<1);
    seen.push(choice);
    if(seen.length>6)seen.shift();
  }
});
test('A post-turn star preserves the preceding route only in the reaction window',()=>{
  const prev={leg:3}, next={leg:4,block:1};
  assert.equal(attribute(next,prev),prev);
  assert.equal(attribute({...next,block:5},prev),prev);
  assert.equal(attribute({...next,block:6},prev).leg,4);
  assert.equal(attribute(next,null),next);
});
test('Queued feedback survives failed delivery, reload and the offline cap on summaries',async()=>{
  const values=new Map<string,string>();
  const store={get length(){return values.size;},key:(i:number)=>[...values.keys()][i],
    setItem:(k:string,v:string)=>values.set(k,v),getItem:(k:string)=>values.get(k),removeItem:(k:string)=>values.delete(k)};
  const e=(i:number,type:string)=>({eventId:String(i),type,sid:'a'.repeat(32),study:STUDY});
  const damaged='fluoddity.'+STUDY+'.pending.damaged';
  values.set(damaged,'{');
  const pending=mailbox(store,async()=>false);
  for(let i=0;i<100;i++)pending.add(e(i,'morph-pass'));
  pending.add(e(100,'morph-moment'));pending.add(e(101,'morph-annotation'));
  assert.equal(pending.state().pending,66);
  const received:string[]=[];
  const next=mailbox(store,async(row:{eventId:string})=>{received.push(row.eventId);return true;});
  await next.flush();
  assert.equal(received.length,66);
  assert.deepEqual(received.slice(-2),['100','101']);
  assert.deepEqual([...values.keys()],[damaged]);
});
