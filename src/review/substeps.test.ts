import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const f='./substeps.js',g='./clock.js',h='./continuity.js',q='./trajectory.js';
const {between,TurnLog}=await import(f);
const {ReviewClock,STRIDE,splitSteps}=await import(g);
const {baseHue}=await import(h);
const {plan}=await import(q);
const read=(s:string)=>JSON.parse(readFileSync(new URL(s,import.meta.url),'utf8'));
const src=read('./undertow.json'),{pairs,saves}=read('./tourPairs.json');
const docs={...src.ancestors,...saves};
for(const r of src.children)docs[r.name]=r.doc;

test('Smooth tour samples all 504 ticks of every path, without touching endpoints or defaults',()=>{
  const origin=JSON.stringify(docs);
  const different=[];
  for(const {a,b} of pairs)for(const [from,to] of [[a,b],[b,a]]){
    const ref=plan(docs,from,to).docs;
    const trial=plan(docs,from,to,true).docs;
    if(JSON.stringify(ref)!==JSON.stringify(trial))different.push(from+' / '+to);
    for(const targets of [ref,trial]){
      let last=docs[from],prior=baseHue(last.configs[0]),total=0;
      for(const target of targets){
        assert.equal(between(last,target,0),last);
        for(let i=1;i<=STRIDE;i++){
          const doc=between(last,target,i),c=doc.configs[0];
          if(i===STRIDE)assert.equal(doc,target);
          assert.ok(c.rule.every(Number.isFinite));
          assert.ok(Number.isFinite(doc.world.trail_persistence));
          assert.equal(c.misc.cohorts,1);
          assert.equal(c.sensor.mutation_scale,0);
          assert.equal(c.misc.hazard_rate,0);
          const hue=baseHue(c),d=hue-prior,arc=Math.abs(d-Math.round(d));
          assert.ok(arc<.0015);
          total+=arc;
          prior=hue;
        }
        last=target;
      }
      assert.ok(total<=.500001);
      assert.equal(last,docs[to]);
    }
  }
  assert.deepEqual(different,['Snow Waltz / Lightning Orchard','Tidal Harp / Halo Break','Lightning Orchard / Night Sail']);
  assert.equal(JSON.stringify(docs),origin);
});

test('Direction summaries unwrap the field, ignore small movements and keep history across a join',()=>{
  const a=new TurnLog();
  const xy=(x:number)=>new Float32Array([x,0,5,6]);
  a.observe(xy(509),34);
  a.frame(null,1);a.frame(29,2);
  a.observe(xy(1),35);
  a.observe(xy(509),36);
  const old=a.rows;
  a.observe(xy(1),1);
  assert.deepEqual(old[1],[0,0,2,1,29,1]);
  assert.equal(old[2][0],500);
  assert.deepEqual(a.rows,[[500,500,0,0,0,0]]);
});

test('Rounded timestamps keep their cadence and split batches hit each substep once',()=>{
  for(const hz of [30,60,120]){
    const clock=new ReviewClock(.25);
    const counts=Array.from({length:hz*10},(_,i)=>clock.take(Math.round(i*1000/hz)));
    assert.ok(counts.every((n,i)=>n===(i===0?1:hz===120?1-i%2:60/hz)));
    assert.equal(clock.take(30000),1);
    assert.equal(clock.take(30001,Infinity,4),4);
    clock.reset();
    assert.equal(clock.take(30002),1);
  }
  let remaining=0,tick=0;
  for(const budget of [1,12,2,30,4,60,5]){
    for(const part of splitSteps(budget,remaining)){
      remaining=part.remaining;
      for(let i=0;i<part.steps;i++){
        assert.equal(STRIDE-remaining-(part.steps-1-i),tick++%STRIDE+1);
      }
    }
  }
});
