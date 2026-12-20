import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src='./familySession.js';
const {KEY,STUDY,checkQueue,position,roundOf,sample}=await import(src);
import {encodeShareLink} from '../config/shareLink.ts';

type Entry={id:string, line:string, doc:{world:{boundary_conditions:number},configs:{rule:number[],misc:{cohorts:number}}[]}};
const queue:Entry[]=JSON.parse(readFileSync(new URL('./beyond.json',import.meta.url),'utf-8'));
test('two children from every family, one per round in matching order',()=>{
  checkQueue(queue);
  const names=['Billows','Etheric','Ectoplasm_Parent','Gas-blue-flame','Piss','Spiral-varieties'];
  assert.deepEqual(queue.map(item=>item.line),[...names,...names]);
  assert.equal(new Set(queue.map(item=>JSON.stringify(item.doc.configs[0]!.rule))).size,12);
  assert.equal(new Set(queue.map(item=>encodeShareLink(item.doc))).size,12);
  assert.equal(queue[5]!.doc.configs[0]!.misc.cohorts,16);
  assert.equal(queue[11]!.doc.configs[0]!.misc.cohorts,16);
  assert.equal(queue[4]!.doc.world.boundary_conditions,2);
  assert.throws(()=>checkQueue(queue.slice(1)));
  assert.throws(()=>checkQueue([...queue.slice(0,6),...queue.slice(6).reverse()]));
});
test('comments, ratings, reload, two rounds and undo',()=>{
  assert.notEqual(KEY,'fluoddity.review.07');
  const events:Record<string,unknown>[]=[];
  for(let i=0;i<12;i++) {
    assert.equal(roundOf(position(events,queue)),i<6?1:2);
    const e={eventId:'id'+i,child:queue[i]!.id,index:i,study:STUDY,subject:'creature',
      vote:[1,-1,null][i%3],comment:i%3===2?'worth revisiting':''};
    events.push(e);
    assert.equal(position(structuredClone(events),queue),i+1);
    events.push({undo:e.eventId});
    assert.equal(position(events,queue),i);
    events.push({...e,eventId:'repeat'+i});
    assert.equal(position(events,queue),i+1);
  }
  assert.equal(position(events,queue),12);
  assert.throws(()=>position([{...events[0],index:1}],queue));
  assert.throws(()=>position([{...events[0],study:7}],queue));
});
test('motion samples respect world boundary settings',()=>{
  assert.deepEqual(sample([255.8,0],[-255.8,0],true),[4,0]);
  assert.deepEqual(sample([255.8,0],[-255.8,0],false),[5116,1000]);
});
