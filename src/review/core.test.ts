import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Load the same ES module as the browser.
const src = './core.js';
const { Journey, parentsOf, lineage, studioUrl, measure, completed, reviewed, afterFeedback, resumeIndex, nextOpen, mergeApprovals, POOL, interpolate } = await import(src);
const data = (file:string) => JSON.parse(readFileSync(new URL(file,import.meta.url),'utf8'));
const a = new Float32Array(80).fill(0.3), b = new Float32Array(80).fill(0.8);
const anchors = [a,b,new Float32Array(80)];

test('roundtrip all 360 controllers and pair plans',()=>{
  const parent=data('../../configs/Jensen/Indigo-flame-society.json').configs[0].rule;
  const children=data('children.json'), routes=data('routes.json'), backup=data('alternatives.json');
  assert.equal(children.length,360);
  const digest=createHash('sha256'), ids=new Set<string>();
  for(let i=0;i<children.length;i++) {
    const [id,,,edits]=children[i];
    ids.add(id);
    digest.update(new Float32Array(Object.assign([...parent],edits)));
    for(const code of [routes[i],backup[i]]) assert.ok(Number.isInteger(code)&&code>=0&&code<6);
    if(i>0) assert.notEqual(routes[i],backup[i]);
  }
  assert.equal(ids.size,360);
  assert.equal(digest.digest('hex'),'3af62228d35db09dfc51161a25608644348ea06c4ef0b814384e80ac4db9ee1c');
});

test('all paths use exact endpoints and preserve intervening weights on interruption',()=>{
  for(let code=0;code<6;code++) {
    assert.equal(interpolate(a,b,anchors,code,0),a);
    assert.equal(interpolate(a,b,anchors,code,1),b);
    const trip=new Journey(anchors);
    trip.start(a);
    assert.equal(trip.next().reset,true);
    trip.start(b,'one',code);
    for(let i=1;i<=26;i++) assert.equal(trip.next().reset,false);
    const intermediate=trip.rule;
    trip.start(a,'two',0);
    assert.equal(trip.startRule,intermediate);
    for(let i=1;i<=56;i++) assert.equal(trip.next().reset,false);
    assert.equal(trip.rule,a);
    assert.equal(trip.next().rule,null);
  }
});

test('motion wraps and sustained low motion triggers a bounded reroute',()=>{
  const prev=measure([255,511],null);
  const now=measure([-255,-511],prev);
  assert.ok(Math.abs(now.input[0]-Math.sqrt(8))<1e-6);
  const trip=new Journey(anchors);
  trip.start(a);
  trip.observe([1,1],trip.next());
  trip.start(b,'source',0,4);
  for(let i=0;i<60;i++) trip.observe([1,1],trip.next());
  assert.equal(trip.paths.length,3);
  assert.equal(trip.paths[1][1],4);
  assert.equal(trip.rule,b);
  assert.equal(trip.next().rule,null);
});

test('ratings, comment-only reviews, undo and completion',()=>{
  const reviews=[{eventId:'a',index:0,vote:1},{eventId:'b',index:1,comment:'shape'}];
  assert.equal(nextOpen(completed(reviews),1,2),2);
  assert.equal(nextOpen(completed([...reviews,{undo:'a'}]),1,2),0);
});
test('the approvals merge once and leave existing likes and fresh catalogs alone',()=>{
  const storage=new Map();
  const fake={getItem:(k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v)};
  const approved=[['First',{}],['Two words',{}]];
  mergeApprovals(fake,approved);
  assert.equal(storage.size,0);
  storage.set(POOL,JSON.stringify([{name:'Two-words',likes:0},{name:'Keep',likes:8}]));
  mergeApprovals(fake,approved);
  mergeApprovals(fake,approved);
  assert.deepEqual(JSON.parse(storage.get(POOL)).map((x:{likes:number})=>x.likes),[0,8,1]);
});

const clockFile='./clock.js';
const { ReviewClock, STRIDE, splitSteps }=await import(clockFile);

test('real-time review runs at 60 steps per second on different displays',()=>{
  for(const fps of [24,30,60,90,120,144]){
    const clock=new ReviewClock();
    let n=0, remaining=STRIDE, samples=0;
    for(let i=0;i<fps*14;i++) {
      const steps=clock.take(i*1000/fps,remaining);
      assert.ok(steps>=0 && steps<=remaining);
      remaining-=steps;
      n+=steps;
      if(remaining===0){
        samples++;
        assert.equal(n,samples*14);
        if(samples===56) assert.ok(Math.abs(i/fps-784/60)<0.06);
        remaining=STRIDE;
      }
    }
    assert.ok(Math.abs(n-840)<=2);
  }
});

test('the clock drops background time and defers updates across a sample boundary',()=>{
  const timer=new ReviewClock();
  assert.equal(timer.take(0,14),1);
  assert.equal(timer.take(1,13),0);
  assert.equal(timer.take(50,1),1);
  assert.equal(timer.take(51,14),2);
  assert.equal(timer.take(30001,12),1);
  timer.reset();
  assert.equal(timer.take(30070,11),1);
});

test('transition votes and comments stay put and only the creature completes its slot',()=>{
  const a={subject:'creature',eventId:'a',index:0,vote:1};
  const b={subject:'creature',eventId:'b',index:1,comment:'creature'};
  for(const data of [{vote:1},{vote:-1},{comment:'handoff'}]) {
    const t={...data,index:1,fromId:'first',eventId:'t',subject:'transition'};
    assert.equal(afterFeedback([a],t,2),1);
    assert.deepEqual([...reviewed([a,t])],[0]);
    assert.equal(afterFeedback([a,t],b,2),2);
    assert.equal(reviewed([a,t,b]).size,2);
    assert.equal(nextOpen([a,t],0,2),1);
    assert.deepEqual(completed([a,t,{undo:'t'}]),[a]);
    assert.deepEqual(completed([a,t,b,{undo:'b'}]),[a,t]);
  }
});
test('old transition-only ratings resume once, preserving subsequent navigation and undo',()=>{
  const t={eventId:'t',index:2,subject:'transition'};
  const state={index:3,events:[t]};
  assert.equal(resumeIndex(state,4),2);
  assert.equal(resumeIndex({...state,separateReviews:true},4),3);
  assert.equal(resumeIndex({...state,events:[t,{undo:'t'}]},4),3);
  const events=[t,...[0,1,3].map(index=>({eventId:String(index),index,subject:'creature'}))];
  assert.equal(resumeIndex({index:4,events},4),2);
  events.push({index:2,subject:'creature',eventId:'2'});
  assert.equal(resumeIndex({index:4,events},4),4);
});

test('review speeds keep every 14-step observation, including across live changes',()=>{
  for(const fps of [60,120]) {
    for(const rate of [1,2,5,14,15,31,60]) {
      const clock=new ReviewClock();
      let total=0,remaining=0,observations=0;
      for(let i=0;i<fps;i++){
        const budget=clock.take(1000*i/fps,Infinity,rate);
        let presented=0;
        for(const part of splitSteps(budget,remaining)){
          assert.ok(part.steps>0 && part.steps<=14);
          assert.equal(part.first,remaining===0);
          total+=part.steps;
          remaining=part.remaining;
          if(!remaining) assert.equal(++observations*14,total);
          if(part.present) presented++;
        }
        assert.equal(presented,budget>0?1:0);
      }
      assert.ok(Math.abs(total-rate*60)<=rate);
      assert.equal(observations,Math.floor(total/14));
    }
  }
  const live=new ReviewClock();
  assert.equal(live.take(0,Infinity,1),1);
  assert.equal(live.take(17,Infinity,60),60);
  assert.deepEqual([...splitSteps(60,13)].map(p=>p.steps),[13,14,14,14,5]);
  assert.equal(live.take(34,Infinity,1),1);
  assert.equal(live.take(30000,Infinity,1),1);
});

test('Dawn Swell restarts its own controller after morphing from Hidden Sea',()=>{
  const [,,[id,name,parent,edits]]=data('children.json');
  assert.equal(id,'m07-0332');
  assert.equal(name,'Dawn Swell');
  assert.equal(lineage(parent),'Child of Lightning Orchard');
  const base=data('../../configs/Jensen/Indigo-flame-society.json').configs[0].rule;
  const dawn=new Float32Array(Object.assign([...base],edits));
  const orchard=new Float32Array(data('../../configs/Jensen/Lightning Orchard.json').configs[0].rule);
  assert.deepEqual([...dawn.keys()].filter(i=>dawn[i]!==orchard[i]),[46,53,58,72]);
  const [, [oldId,,,priorEdits]]=data('children.json');
  const source=new Float32Array(Object.assign([...base],priorEdits));
  const trip=new Journey([base,orchard,base]);
  trip.start(source);
  trip.observe([1,2],trip.next());
  trip.start(dawn,oldId,4,2);
  for(let k=0;k<16;k++) trip.next();
  const stale=trip.next();
  trip.start(dawn);
  const restart=trip.next();
  assert.equal(restart.reset,true);
  assert.equal(trip.prev,null);
  assert.equal(trip.fromId,null);
  assert.equal(trip.observe([2,3],stale),false);
  assert.deepEqual(restart.rule,dawn);
  assert.equal(trip.next().reset,false);
});
test('both shapes open the same controller, with automatic evolution off',()=>{
  assert.deepEqual(parentsOf('Cross'),['Glasswing','Lightning Orchard']);
  for(const square of [true,false]){
    const link=new URL(studioUrl('Lightning Orchard','#b=abc',square),'https://example.com/review.html');
    assert.equal(link.searchParams.get('canvasAspect'),square?'1':'0.5');
    assert.equal(link.searchParams.get('worldSize'),'0.5');
    assert.equal(link.searchParams.get('name'),'Lightning Orchard');
    assert.equal(link.searchParams.has('noevolve'),true);
    assert.equal(link.hash,'#b=abc');
  }
});
