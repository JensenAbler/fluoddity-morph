import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src='./nursery2Session.js';
const {KEY,STUDY,COUNT,checkQueue,position}=await import(src);
import {decodeShareLink, encodeShareLink} from '../config/shareLink.ts';

type Entry={id:string, code:string, breeder:string, parent:string, parentLink:string, how:string,
  doc:{version:number, configs:{rule:number[],misc:{cohorts:number}}[]}};
const queue:Entry[]=JSON.parse(readFileSync(new URL('./nursery2.json',import.meta.url),'utf-8'))
  .map((item:Entry&{link:string})=>({...item,doc:decodeShareLink(item.link) as Entry['doc']}));
test('sixteen round-two children, each with a parent that opens in the studio',()=>{
  checkQueue(queue);
  assert.equal(queue.length,COUNT);
  assert.equal(new Set(queue.map(item=>encodeShareLink(item.doc))).size,COUNT);
  for(const item of queue) {
    const parent=decodeShareLink(item.parentLink) as Entry['doc'];
    assert.equal(parent.configs[0]!.rule.length,80);
    assert.notDeepEqual(parent.configs[0]!.rule,item.doc.configs[0]!.rule);
  }
  assert.throws(()=>checkQueue(queue.slice(1)));
  assert.throws(()=>checkQueue(queue.map((q,i)=>i?q:{...q,parentLink:''})));
});
test('votes, comments, reload and undo',()=>{
  assert.notEqual(KEY,'fluoddity.review.nursery-pairs-1');
  const events:Record<string,unknown>[]=[];
  for(let i=0;i<queue.length;i++) {
    const e={eventId:'id'+i,child:queue[i]!.id,index:i,study:STUDY,subject:'creature',vote:[1,-1,null][i%3],comment:i%3===2?'note':''};
    events.push(e);
    assert.equal(position(structuredClone(events),queue),i+1);
    events.push({undo:e.eventId});
    assert.equal(position(events,queue),i);
    events.push({...e,eventId:'again'+i});
  }
  assert.equal(position(events,queue),queue.length);
  assert.throws(()=>position([{...events[0],study:'nursery-pairs-1'}],queue));
});
