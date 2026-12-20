import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const cross='./crossings.js',session='./undertowSession.js';
const {CROSSINGS,STUDY,routeStep,CrossingTrace}=await import(cross);
const {PATHS,START,END,atStep,position}=await import(session);
const {children,ancestors}=JSON.parse(readFileSync(new URL('./undertow.json',import.meta.url),'utf8'));
const parents={...ancestors};
for(const c of children)parents[c.name]=c.doc;

test('Twelve blind crossings retain the original pair, cadence and endpoints',()=>{
  const originals=JSON.stringify(parents);
  assert.equal(CROSSINGS.length,12);
  assert.equal(new Set(CROSSINGS.map((x:{code:string})=>x.code)).size,12);
  for(const [i,item] of CROSSINGS.entries()){
    const a=i%2?'Night Sail':'Bellflower', b=i%2?'Bellflower':'Night Sail';
    assert.equal(item.line,a);
    assert.equal(item.name,b);
    assert.equal(routeStep(item,parents,0),parents[a]);
    assert.equal(routeStep(item,parents,START-14),parents[a]);
    assert.equal(routeStep(item,parents,END-14),parents[b]);
    assert.equal(routeStep(item,parents,END+700),parents[b]);
    let edits=0;
    for(let j=1;j<=36;j++){
      const t=START+14*(j-1),d=routeStep(item,parents,t),c=d.configs[0],ref=atStep(item,parents,t);
      assert.equal(d.world.boundary_conditions,1);
      assert.equal(c.misc.cohorts,1);
      assert.equal(c.sensor.mutation_scale,0);
      assert.equal(c.rule.length,80);
      assert.ok(c.rule.every(Number.isFinite));
      if(item.delta && j>10 && j<26){
        const phase=ref.configs[0].rule[55];
        assert.equal(c.rule[55],Math.fround(phase)+.12*(1-((j-18)/8)**2)**2);
        ref.configs[0].rule[55]=c.rule[55];
        edits++;
      }
      assert.deepEqual(d,ref);
      if(['FG','RD'].includes(item.code))assert.deepEqual(d,atStep(PATHS[item.code==='FG'?2:3],parents,t));
    }
    assert.equal(edits,item.delta?15:0);
  }
  assert.equal(JSON.stringify(parents),originals);
});
test('Both stall labels and highlights are independent of arrival ratings',()=>{
  const events:Record<string,unknown>[]=[];
  for(const [index,item] of CROSSINGS.entries()){
    const r={index,study:STUDY,child:item.id};
    for(const kind of ['stray','scene','highlight']){
      events.push({...r,kind,eventId:kind+index,subject:'moment'});
      assert.equal(position(events,CROSSINGS,STUDY,'transition'),index);
    }
    events.push({...r,eventId:'rating'+index,subject:'transition'});
    assert.equal(position(events,CROSSINGS,STUDY,'transition'),index+1);
  }
  events.push({undo:'rating11'});
  assert.equal(position(events,CROSSINGS,STUDY,'transition'),11);
  assert.throws(()=>position(events,CROSSINGS,'undertow-paths-1','transition'));
});
test('A wrap is short, a repeated stall is counted, opposed local travel cancels',()=>{
  const s=new CrossingTrace();
  const a=[255.75,0,8,0,9,0],b=[-255.75,0,10,0,7,0];
  s.observe(b,a,588);
  assert.deepEqual(s.snapshot(),[[588,3,1,null,150,17]]);
  s.observe(a,b,602);
  const first=s.snapshot();
  assert.equal(first[1][3],1);
  s.observe(b,a,END+70);
  assert.deepEqual(first,s.snapshot());
  s.reset();
  assert.deepEqual(s.snapshot(),[]);
});
