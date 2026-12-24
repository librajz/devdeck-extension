import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import '../extension/runtime.js';
import '../extension/workspace.js';
import '../extension/feed-core.js';
import '../extension/feed-format.js';
import '../extension/feed-groups.js';
import '../extension/feed-request.js';
import '../extension/symbols.js';
import '../extension/graphics.js';
import '../extension/feed-panel.js';
import '../extension/group-panel.js';

globalThis.document={hidden:false,getElementById:()=>null};
globalThis.requestAnimationFrame=fn=>setTimeout(fn,0);
globalThis.cancelAnimationFrame=clearTimeout;
const feeds=['a','b','c'].map((key,i)=>GPFeeds.normalize({id:'feed-'+key.repeat(8),title:key,kind:'json',
  url:'https://example.org/list',rules:i===2?{title:'name'}:{},minutes:i===2?15:5}));
const [a,b,c]=feeds.map(f=>f.id);
const groups=[[a,b],[a,c],[a]].map((members,i)=>GPFeedGroups.normalize({
  id:'group-0000000'+i,title:'Group',members},feeds));
function setup(t){
  let now=1000000;
  const reads=[],saved={},messages=[],requests=[];
  const session={
    async get(keys){
      reads.push(keys);
      if(session.broken)throw Error('storage');
      return structuredClone(Object.fromEntries(keys.map(k=>[k,saved[k]])));
    },
    async set(data){Object.assign(saved,structuredClone(data));}
  };
  const provider=GPFeedRequest.create({request:async url=>{
    const job=Promise.withResolvers();
    requests.push(job);
    const text=await job.promise;
    return new Response(text);
  }});
  const panels=GPFeedPanels.create({session,clock:()=>now,t:x=>x,send:async(_,payload)=>{
    messages.push(payload.input.url);
    return provider.query(payload.input);
  }});
  t.after(()=>panels.clear());
  const mount=()=>panels.mount(feeds,true,null,groups);
  const settle=async(title='Item')=>{
    await wait(0);
    requests.at(-1).resolve(JSON.stringify([{title,name:'Name'}]));
    await Promise.all(feeds.map(f=>panels.sample(f.id)?.pending));
  };
  return {panels,mount,settle,reads,requests,messages,saved,session,tick:ms=>{now+=ms;panels.run();}};
}
test('three overlapping groups batch reads, share mappings and still parse different fields independently',async t=>{
  const {panels,mount,settle,reads,requests,messages,saved,tick}=setup(t);
  mount();
  await settle();
  assert.equal(reads.length,1);
  assert.equal(reads[0].length,3);
  assert.equal(messages.length,2);
  assert.equal(requests.length,1);
  assert.equal(panels.sample(a).rows,panels.sample(b).rows);
  assert.equal(panels.sample(a).rows[0].title,'Item');
  assert.equal(panels.sample(c).rows[0].title,'Name');
  assert.equal(Object.keys(saved).length,3);
  panels.clear();
  mount();
  await wait(0);
  assert.equal(reads.length,2);
  assert.equal(requests.length,1);
  tick(300001);
  await settle('Changed');
  assert.equal(requests.length,2);
  assert.equal(messages.length,3);
  assert.equal(reads.at(-1).length,2);
  assert.equal(panels.sample(b).rows[0].title,'Changed');
  assert.equal(panels.sample(c).ts,1000000);
});
test('overlapping refresh callers wait for shared work and a later manual refresh starts a new request',async t=>{
  const {panels,mount,settle,reads,requests,session}=setup(t);
  session.broken=true;
  mount();
  await settle();
  const first=panels.refresh(groups[0].id);
  let done=false;
  const second=panels.refresh(groups[2].id).then(()=>{done=true;});
  await wait(0);
  assert.equal(done,false);
  assert.equal(reads.length,2);
  assert.equal(requests.length,2);
  requests.at(-1).reject(Error('offline'));
  await Promise.all([first,second]);
  assert.equal(panels.sample(a).error,'network');
  assert.equal(panels.sample(b).rows[0].title,'Item');
  const third=panels.refresh(groups[2].id);
  await settle('Updated');
  await third;
  assert.equal(requests.length,3);
  assert.equal(panels.sample(a).rows[0].title,'Updated');
  assert.equal(panels.sample(b).rows[0].title,'Item');
});
test('clearing a workspace discards both pending mappings and late writes',async t=>{
  const {panels,mount,requests,saved}=setup(t);
  mount();
  await wait(0);
  const jobs=feeds.map(f=>panels.sample(f.id).pending);
  panels.clear();
  requests[0].resolve('[{"title":"Old"}]');
  await Promise.all(jobs);
  assert.equal(panels.sample(a),undefined);
  assert.deepEqual(saved,{});
});

test('changing a template ID reuses only valid full mapped rows and records the original fetch time',async t=>{
  const {panels,mount,settle,requests,messages,saved,tick}=setup(t);
  mount();
  await settle();
  const source=panels.sample(a),other={...feeds[0],id:'feed-dddddddd',title:'Another view',mode:'cards'};
  tick(1000);
  panels.mount([other],true);
  await panels.sample(other.id).pending;
  assert.equal(messages.length,2);
  assert.equal(requests.length,1);
  const reused=panels.sample(other.id);
  assert.equal(reused.rows,source.rows);
  assert.equal(reused.ts,source.ts);
  assert.equal(reused.due,source.due);
  assert.equal(saved[GPFeedPanels.prefix+other.id].ts,source.ts);
  panels.clear();
  panels.mount([other],true);
  await panels.sample(other.id).pending;
  assert.equal(requests.length,1);
  assert.equal(panels.sample(other.id).rows[0].title,'Item');
});
test('a newer session entry wins over an older in-page mapping',async t=>{
  const {panels,mount,settle,saved,messages,tick}=setup(t);
  mount();await settle();tick(1000);
  const target={...feeds[0],id:'feed-eeeeeeee'};
  saved[GPFeedPanels.prefix+target.id]={sig:GPFeeds.signature(target),ts:1001000,rows:[{title:'Newer'}]};
  panels.mount([target],true);
  await panels.sample(target.id).pending;
  assert.equal(panels.sample(target.id).rows[0].title,'Newer');
  assert.equal(messages.length,2);
});
test('aliases cannot reuse expired, compact, failed or differently mapped source records',async t=>{
  for(const mode of ['expired','compact','failed','different']){
    const {panels,requests,settle,tick}=setup(t);
    const from={...feeds[0],minutes:30};
    panels.mount([from],true);
    await settle();
    const old=panels.sample(a);
    if(mode==='expired')tick(300001);
    if(mode==='compact')old.compact='1:source:false';
    if(mode==='failed')old.error='network';
    const target=mode==='different'?feeds[2]:feeds[1];
    panels.mount([target],true);
    await wait(0);
    assert.equal(requests.length,2,mode);
    requests[1].resolve('[{"title":"Refetched","name":"Changed"}]');
    await panels.sample(target.id).pending;
    assert.equal(panels.sample(target.id).rows[0].title,mode==='different'?'Changed':'Refetched');
    panels.clear();
  }
});
