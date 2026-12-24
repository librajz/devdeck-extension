import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/boards.js';

function setup() {
  const data=GP.state({}),messages=[],reads=[],paints=[];
  const boards=GPBoards.create({
    storage:{get:async key=>{reads.push(key);return {};}},
    send:(type,args)=>{
      const request=Promise.withResolvers();
      messages.push({type,...args,...request});
      return request.promise;
    },
    visible:()=>['top','list','watch'],periodFor:()=>data.view.overviewPeriod,
    boardLimit:area=>data.settings[area+'Count'],schedulePaint:id=>paints.push(id),state:()=>data
  });
  return {boards,data,messages,reads,paints};
}
const events=(n)=>({ts:Date.now(),eventDate:new Date(Date.now()+8*3600000).toISOString().slice(0,10),
    source:'events',items:[{fullName:'a/b',stars:17,forks:2,
    growth:{daily:{stars:n,forks:1}}}],eventMeta:{repositories:9},eventStatus:'ready'});
test('top and list share one event projection without probing nonexistent local keys',async()=>{
  const {boards,messages,reads}=setup();
  const done=Promise.all([boards.load('top'),boards.load('list')]);
  assert.deepEqual(messages.map(m=>m.source),['events']);
  messages[0].resolve(events(4));
  await done;
  assert.equal(boards.panels.list.items[0].delta,4);
  assert.equal(boards.panels.top.items[0].delta,4);
  assert.equal(boards.eventMeta().repositories,9);
  assert.deepEqual(reads,[]);
});
test('an invalidated event response cannot paint or evict the new generation',async()=>{
  const {boards,messages,paints}=setup();
  const old=boards.load('top');
  boards.invalidate();
  const next=boards.load('top');
  messages[1].resolve(events(8));
  await next;
  messages[0].resolve(events(2));
  await old;
  assert.equal(boards.panels.top.items[0].delta,8);
  assert.deepEqual(paints,['top']);
});
test('changing the period reads live state and routes totals to GitHub',async()=>{
  const {boards,data,messages,reads}=setup();
  data.view.overviewPeriod='all';
  const pending=boards.load('list');
  await Promise.resolve();
  assert.equal(messages[0].source,'github');
  assert.equal(messages[0].type,'query');
  assert.equal(reads.length,1);
  messages[0].resolve({ts:Date.now(),items:[],source:'search'});
  await pending;
  assert.equal(boards.panels.list.loading,false);
});
