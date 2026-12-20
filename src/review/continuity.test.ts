import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const f='./loopPolicy.js',g='./tour.js',h='./continuity.js',q='./trajectory.js';
const {Pilot,WARM,LENGTH}=await import(f);
const {Tour}=await import(g);
const {baseHue,applyContinuity}=await import(h);
const {plan,next,MODEL}=await import(q);
const read=(s:string)=>JSON.parse(readFileSync(new URL(s,import.meta.url),'utf8'));
const src=read('./undertow.json'),{pairs,saves}=read('./tourPairs.json');
const docs={...src.ancestors,...saves};
for(const r of src.children)docs[r.name]=r.doc;

test('The path is fixed before departure and independent of live observations',()=>{
  const origin=JSON.stringify(docs);
  const make=()=>Object.assign(new Pilot(docs,new Tour(pairs)),{planner:plan,next});
  const a=make(),b=make();
  let total=0,prior=0,arrivals=0;
  for(let k=0;k<WARM+20*LENGTH;k+=14){
    const v=a.next(),u=b.next();
    assert.deepEqual(v,u);
    assert.equal(v.model,MODEL);
    assert.ok(!('motion' in v)&&!('guard' in v)&&!('reset' in v));
    const c=v.doc.configs[0];
    if(!v.block)assert.equal(v.doc,docs[v.line]);
    else {
      if(v.block===1){total=0;prior=baseHue(docs[v.line].configs[0]);}
      assert.equal(a.path.docs.length,36);
      assert.equal(v.doc,a.path.docs[v.block-1]);
      const hue=baseHue(c),d=hue-prior;
      const distance=Math.abs(d-Math.round(d));
      assert.ok(distance<.021);
      total+=distance;
      prior=hue;
      assert.equal(v.doc.world.boundary_conditions,1);
      assert.equal(c.rule.length,80);
      assert.ok(c.rule.every(Number.isFinite));
      assert.equal(c.misc.hazard_rate,0);
      assert.equal(c.sensor.mutation_scale,0);
      assert.equal(c.force2.gravity_force,0);
      assert.equal(c.force2.gravity_strafe,0);
      assert.equal(c.misc3.gravity_trails,0);
      const adjusted=applyContinuity(v,docs);
      assert.equal(adjusted.doc.configs[0].rule,c.rule);
      if(v.block===36){
        arrivals++;assert.ok(total<=.500001);
        assert.equal(v.doc,docs[v.name]);
      }
    }
    a.observe(new Float32Array([k%97,1,k%53,2]),k+14);
    b.observe(new Float32Array(4),k+14);
  }
  assert.equal(arrivals,20);assert.equal(JSON.stringify(docs),origin);
});
test('The family player runs the stock compute pipeline with no motion override',()=>{
  const world=readFileSync(new URL('./familyWorld.js',import.meta.url),'utf8');
  assert.doesNotMatch(world,/momentum\.wgsl|carry\[index\]|withMomentum|\.motion\b|u\[6\]\s*=/);
  assert.match(world,/Object.entries\(shader\)/);
});
