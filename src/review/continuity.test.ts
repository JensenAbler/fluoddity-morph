import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const f='./loopPolicy.js',g='./tour.js',h='./continuity.js';
const {Pilot,WARM,LENGTH}=await import(f);
const {Tour}=await import(g);
const {baseHue,applyContinuity}=await import(h);
const read=(s:string)=>JSON.parse(readFileSync(new URL(s,import.meta.url),'utf8'));
const src=read('./undertow.json'), {pairs,saves}=read('./tourPairs.json');
const docs={...src.ancestors,...saves};
for(const r of src.children)docs[r.name]=r.doc;

test('Tour takes the short hue arc both ways without modifying weights or endpoint saves',()=>{
  const origin=JSON.stringify(docs);
  const pilot=new Pilot(docs,new Tour(pairs));
  let sum=0,prior=0,arrivals=0;
  for(let k=0;k<WARM+20*LENGTH;k+=14){
    const raw=pilot.next(), next=applyContinuity(raw,docs);
    const c=next.doc.configs[0], ref=raw.doc.configs[0];
    if(k<WARM)assert.equal(next,raw);
    else {
      if(next.block===1){sum=0;prior=baseHue(docs[next.line].configs[0]);}
      const hue=baseHue(c),d=hue-prior;
      const distance=Math.abs(d-Math.round(d));
      assert.ok(distance<.021);
      sum+=distance;
      prior=hue;
      assert.equal(next.motion,.8);
      assert.equal(c.rule,ref.rule);
      assert.deepEqual({...c,misc3:{...c.misc3,color_offset:ref.misc3.color_offset}},ref);
      if(next.block===36){
        arrivals++;
        assert.ok(sum<=.500001);
        assert.equal(next.doc,docs[next.name]);
      }
    }
    pilot.observe(new Float32Array([k%97,1,k%53,2]),k+14);
  }
  assert.equal(arrivals,20);
  assert.equal(JSON.stringify(docs),origin);
});
