import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const a='./transfer.js',b='./trajectory.js',c='./continuity.js',d='./substeps.js';
const {transfer,sample}=await import(a);
const {plan}=await import(b);
const {baseHue}=await import(c);
const {between}=await import(d);
const read=(s:string)=>JSON.parse(readFileSync(new URL(s,import.meta.url),'utf8'));
const data=read('./undertow.json'),{pairs,saves}=read('./tourPairs.json');
const docs={...data.ancestors,...saves};
for(const r of data.children)docs[r.name]=r.doc;

test('Joined paths keep every endpoint, the neutral hue at every tick and all 13 controls',()=>{
  const original=JSON.stringify(docs);
  const revisions=[];
  for(const {id,a,b} of pairs)for(const [from,to] of [[a,b],[b,a]]){
    const baseline=plan(docs,from,to,true);
    const trial=plan(docs,from,to,true,transfer);
    const key=id+(from===a?'F':'R');
    let changed=false;
    for(let j=0;j<36;j++){
      const last=j?trial.docs[j-1]:docs[from],old=j?baseline.docs[j-1]:docs[from];
      const change={block:j+1,edges:trial.edges};
      for(let k=1;k<=14;k++){
        const ref=between(old,baseline.docs[j],k),doc=sample(last,trial.docs[j],k,change);
        const u=ref.configs[0],v=doc.configs[0],arc=baseHue(u)-baseHue(v);
        assert.ok(Math.abs(arc-Math.round(arc))<1e-8);
        assert.deepEqual(doc.world,ref.world);
        assert.equal(v.misc.hazard_rate,0);
        assert.equal(v.sensor.mutation_scale,0);
        assert.equal(v.misc.cohorts,1);
        assert.ok(v.rule.every(Number.isFinite));
        assert.deepEqual(v.force,u.force);
        if(u.rule.some((n:number,i:number)=>Math.abs(n-v.rule[i])>1e-7))changed=true;
        if(j===35 && k===14)assert.equal(doc,docs[to]);
      }
    }
    if(changed)revisions.push(key);
  }
  assert.deepEqual(revisions,['p01F','p01R','p02F','p02R','p03F','p08R','p10F']);
  assert.equal(JSON.stringify(docs),original);
});
