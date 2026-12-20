import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src='./nurserySession.js';
const {KEY,STUDY,PAIRS,checkQueue,pairOf,position}=await import(src);
import {decodeShareLink, encodeShareLink} from '../config/shareLink.ts';

type Entry={id:string, code:string, breeder:string, line:string, pair:number,
  doc:{version:number, configs:{rule:number[],misc:{cohorts:number}}[]}};
const queue:Entry[]=JSON.parse(readFileSync(new URL('./nursery.json',import.meta.url),'utf-8'))
  .map((item:Entry&{link:string})=>({...item,doc:decodeShareLink(item.link) as Entry['doc']}));
test('sixteen pairs, one ChatGPT and one Claude child of each parent, alternating order',()=>{
  checkQueue(queue);
  assert.equal(queue.length,2*PAIRS);
  assert.equal(queue.filter(q=>q.breeder==='ChatGPT').length,PAIRS);
  for(let p=0;p<PAIRS;p++) {
    assert.equal(queue[2*p]!.breeder,p%2===0?'ChatGPT':'Claude');
    assert.notEqual(queue[2*p]!.breeder,queue[2*p+1]!.breeder);
  }
  assert.equal(new Set(queue.map(item=>encodeShareLink(item.doc))).size,2*PAIRS);
  assert.throws(()=>checkQueue(queue.slice(1)));
  assert.throws(()=>checkQueue([queue[1]!,queue[0]!,...queue.slice(2)].map((q,i)=>({...q,pair:pairOf(i)})).map((q,i)=>i<2?{...q,breeder:'Claude'}:q)));
});
test('votes, comments, reload and undo',()=>{
  assert.notEqual(KEY,'fluoddity.review.13');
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
  assert.throws(()=>position([{...events[0],study:13}],queue));
});
