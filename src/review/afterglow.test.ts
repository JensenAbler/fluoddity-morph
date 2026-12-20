import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeShareLink,decodeShareLink} from '../config/shareLink.ts';
const src='./familySession.js', metrics='./shapeHistory.js';
const {AFTERGLOW,checkQueue,position}=await import(src);
const {ShapeHistory}=await import(metrics);
const read=(f:string)=>JSON.parse(readFileSync(new URL(f,import.meta.url),'utf8'));
const {children,cells}=read('./afterglow.json');
const prior=read('./beyond.json');
test('Afterglow interleaves four Moon Jelly, four Chime offshoots, two each from the upvotes',()=>{
  checkQueue(children,AFTERGLOW);
  assert.throws(()=>checkQueue(children));
  assert.throws(()=>checkQueue(prior,AFTERGLOW));
  assert.deepEqual(Object.keys(cells).sort(),['Chime Garden · R3','Chime Garden · R6']);
  const lines=['Moon Jelly','Chime Garden · R3','Velvet Surge','Moon Jelly','Chime Garden · R6','Live Wire'];
  const rules=new Set();
  for(const [i,entry] of children.entries()){
    assert.equal(entry.line,lines[i%6]);
    assert.equal(entry.id,'a14-'+String(i+1).padStart(2,'0'));
    const parent=cells[entry.line]||prior.find((p:{name:string})=>p.name===entry.line).doc;
    const c=entry.doc.configs[0];
    assert.notDeepEqual(c.rule,parent.configs[0].rule);
    assert.equal(c.misc.cohorts,1);
    assert.equal(c.sensor.mutation_scale,0);
    rules.add(JSON.stringify(c.rule));
    for(const doc of [entry.doc,parent]){
      const fragment=encodeShareLink(doc);
      assert.ok(fragment.startsWith('#b='));
      assert.equal(encodeShareLink(decodeShareLink(fragment)),fragment);
    }
  }
  assert.equal(rules.size,12);
});
test('Study histories are independent and recover after Undo',()=>{
  const events:Record<string,unknown>[]=[];
  for(const [i,item] of children.entries()){
    events.push({eventId:'event'+i,index:i,study:14,subject:'creature',child:item.id,vote:1});
    assert.equal(position(events,children,14),i+1);
    assert.throws(()=>position(events,prior));
  }
  events.push({undo:'event11'});
  assert.equal(position(events,children,14),11);
});
test('Shape record distinguishes rigid translation from spreading, resets and stays bounded',()=>{
  const h=new ShapeHistory(), motion=[10,1000];
  h.observe([0,0,0,0],70,motion);
  h.observe([32,64,32,64],140,motion);
  h.observe([32,64,128,320],210,motion);
  const rows=h.snapshot();
  assert.equal(rows[0][4],null);
  assert.equal(rows[1][4],0);
  assert.ok(rows[2][4]>0);
  assert.equal(rows[2][3],500);
  for(let i=4;i<340;i++)h.observe([0,0,0,0],70*i,motion);
  assert.equal(h.snapshot().length,320);
  assert.equal(rows.length,3);
  h.reset();
  assert.equal(h.snapshot().length,0);
});
