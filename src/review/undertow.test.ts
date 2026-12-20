import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeShareLink,decodeShareLink} from '../config/shareLink.ts';
const moduleName='./undertowSession.js';
const {atStep,checkQueue,position,PATHS,START,END}=await import(moduleName);
const {ancestors,children}=JSON.parse(readFileSync(new URL('./undertow.json',import.meta.url),'utf8'));
test('Twelve distinct children share-link to the selected controllers',()=>{
  checkQueue(children,ancestors);
  assert.throws(()=>checkQueue(children.slice(1),ancestors));
  for(const child of children){
    const c=child.doc.configs[0], parent=ancestors[child.line];
    assert.notDeepEqual(c.rule,parent.configs[0].rule);
    assert.equal(parent.world.boundary_conditions,child.doc.world.boundary_conditions);
    for(const doc of [child.doc,parent]){
      const fragment=encodeShareLink(doc);
      assert.equal(encodeShareLink(decodeShareLink(fragment)),fragment);
    }
  }
});
test('Moments stay on the same creature or crossing and Undo targets a review',()=>{
  for(const [study,queue,subject] of [[15,children,'creature'],['undertow-paths-1',PATHS,'transition']] as const){
    const events:Record<string,unknown>[]=[];
    for(const [index,item] of queue.entries()){
      const rec={index,study,child:item.id};
      events.push({...rec,subject:'moment',eventId:'mark'+index});
      assert.equal(position(events,queue,study,subject),index);
      events.push({...rec,subject,eventId:'rating'+index});
      assert.equal(position(events,queue,study,subject),index+1);
    }
    events.push({undo:'rating'+(queue.length-1)});
    assert.equal(position(events,queue,study,subject),queue.length-1);
    assert.throws(()=>position(events,queue,study,'bad-subject'));
  }
});
test('Six trajectories preserve typed settings and hit their exact endpoints',()=>{
  const before=JSON.stringify(ancestors);
  assert.equal(PATHS.length,6);
  for(const item of PATHS){
    const A=ancestors[item.line],Z=ancestors[item.name];
    assert.equal(atStep(item,ancestors,START-14),A);
    for(let step=START;step<END;step+=14){
      const d=atStep(item,ancestors,step),c=d.configs[0];
      assert.equal(c.misc.cohorts,1);
      assert.equal(c.force2.cohort_fences,false);
      assert.equal(c.sensor.mutation_scale,0);
      assert.equal(d.world.boundary_conditions,1);
      assert.equal(c.rule.length,80);
      assert.ok(c.rule.every(Number.isFinite));
      assert.ok(!JSON.stringify(d).includes('null'));
      if(step===START+17*14){
        const x=(Math.fround(A.configs[0].rule[0])+Math.fround(Z.configs[0].rule[0]))/2;
        const v=item.via?Math.fround(ancestors[item.via].configs[0].rule[0]):0;
        assert.ok(Math.abs(c.rule[0]-(x*(1-item.amount)+item.amount*v))<1e-9);
      }
    }
    assert.equal(atStep(item,ancestors,END-14),Z);
    assert.equal(atStep(item,ancestors,END+700),Z);
  }
  assert.equal(JSON.stringify(ancestors),before);
});
