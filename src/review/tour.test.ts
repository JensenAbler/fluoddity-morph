import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const f='./loopPolicy.js',g='./tour.js',h='./loopEvents.js';
const {Pilot,A,B,WARM,LENGTH,choose}=await import(f);
const {Tour}=await import(g);
const {mailbox,STUDY,attribute}=await import(h);
function json(name:string){return JSON.parse(readFileSync(new URL(name,import.meta.url),'utf8'));}
const data=json('./undertow.json');
const {pairs,saves}=json('./tourPairs.json');
const docs={...data.ancestors,...saves};
for(const r of data.children)docs[r.name]=r.doc;

test('Tour measures each path in both directions and preserves the original policy inputs',()=>{
  assert.equal(pairs.length,10);
  assert.equal(new Set(pairs.map((p:{a:string})=>p.a)).size,10);
  const original=choose(1,[]);
  assert.equal(original.line,A);
  assert.equal(original.name,B);
  assert.equal(original.code,'FD');
  assert.equal(choose(2,[original]).code,'RD');
  for(const pair of pairs){
    assert.equal(Object.keys(pair.descriptors).length,10);
    for(const d of ['F','R'])for(const k of 'DCGIS'){
      const x=pair.descriptors[d+k];
      assert.equal(x.length,10);
      assert.equal(x[0],d==='F'?-1:1);
      assert.ok(x.every(Number.isFinite));
    }
  }
  assert.notDeepEqual(pairs[0].descriptors,pairs[1].descriptors);
  assert.throws(()=>new Tour([...pairs].reverse()));
});
test('Pilot crosses every edge in both directions without re-seeding or drifting at arrivals',()=>{
  const tour=new Tour(pairs), pilot=new Pilot(docs,tour);
  const starts:string[]=[],arrivals:string[]=[];
  let last=pairs[0].a;
  for(let k=0;k<WARM+LENGTH*21;k+=14){
    const m=pilot.next();
    if(k<WARM)assert.equal(m.doc,docs[last]);
    else {
      assert.equal(m.line,last);
      assert.equal(m.doc.world.boundary_conditions,1);
      assert.equal(m.doc.configs[0].sensor.mutation_scale,0);
      assert.ok(m.doc.configs[0].rule.every(Number.isFinite));
      assert.ok(m.alarm>=0 && m.alarm<=1);
      assert.ok(m.amount>=0 && m.amount<=m.peak);
      if(m.block===1)starts.push(tour.pair.id+(tour.reverse?'R':'F'));
      if(m.block===36){
        last=m.name;
        assert.equal(m.doc,docs[last]);
        arrivals.push(last);
      }
    }
    pilot.observe(new Float32Array([k%97,1,k%53,2]),k+14);
  }
  assert.equal(new Set(starts.slice(0,20)).size,20);
  assert.equal(starts[0],starts[20]);
  assert.equal(arrivals[9],pairs[0].a);
  assert.equal(arrivals[19],pairs[0].a);
  assert.equal(arrivals[20],pairs[0].b);
});
test('Holding a pair and resuming never changes the source or interrupts a leg',()=>{
  for(let start=0;start<10;start++){
    const t=new Tour(pairs,start);
    let here=pairs[start].a;
    for(let leg=1;leg<=200;leg++){
      t.hold=leg%13<5;
      const old=t.pair, next=t.next(leg);
      if(t.hold)assert.equal(t.pair,old);
      assert.equal(next.reverse?next.b:next.a,here);
      here=next.reverse?next.a:next.b;
    }
  }
  const prior={leg:2,pair:'p02'};
  assert.equal(attribute({leg:3,block:1,pair:'p03'},prior),prior);
});
test('The two studies cannot drain each other’s queued votes',async()=>{
  const values=new Map<string,string>(),other='boomerang-tour-18';
  const storage={get length(){return values.size;},key:(i:number)=>[...values.keys()][i],
    setItem:(k:string,v:string)=>values.set(k,v),getItem:(k:string)=>values.get(k),removeItem:(k:string)=>values.delete(k)};
  for(const study of [STUDY,other]){
    mailbox(storage,async()=>false,undefined,study).add({study,type:'morph-moment',sid:'a'.repeat(32),eventId:'same'});
  }
  const rows:string[]=[];
  await mailbox(storage,async(e:{study:string})=>{rows.push(e.study);return true;},undefined,other).flush();
  assert.deepEqual(rows,[other]);
  assert.equal(values.size,1);
  assert.equal(mailbox(storage,async()=>false).state().pending,1);
});
