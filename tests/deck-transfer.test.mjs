import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/workspace.js';
import '../extension/feed-core.js';
import '../extension/feed-groups.js';
import '../extension/deck-transfer.js';

globalThis.crypto??=webcrypto;
const api=GPDeckTransfer,tools=['ip','time','json'];
const a='feed-00000001',b='feed-00000002',g='group-00000001';
const feed=(id,path)=>GPFeeds.normalize({id,title:path,url:'https://example.org/'+path,kind:'json',rules:{title:'name'}});
const blank=()=>({feeds:[],groups:[],layout:[],view:{}});
function sample(){
  const feeds=[feed(a,'first'),feed(b,'hidden')];
  const groups=[GPFeedGroups.normalize({id:g,title:'Projects',members:[a],routing:'first',dedupe:'either',
    include:'app',routes:[{name:'New',source:a,exclude:'job'}]},feeds)];
  return {feeds,groups,layout:[{id:'tools',items:['json']},{id:'top',full:true,title:'Star'},{id:g,full:true}],
    view:{topMetric:'forks',query:'sensitive',watchKeyword:'personal'},settings:{token:'private'},favorites:['private']};
}
const packet=()=>api.create(sample(),tools,'News');
const decode=data=>api.parse(JSON.stringify(data),tools);
test('portable backup round trips hidden dependencies, groups, preferences and layout without personal state',()=>{
  const state=sample();
  state.feeds[0].cached='private';
  state.groups[0].metadata='private';
  state.layout[0].secret='private';
  const saved=api.create(state,tools,' News ');
  assert.doesNotMatch(JSON.stringify(saved),/private|personal|sensitive/);
  assert.deepEqual(decode(saved),packet());
  const plan=api.plan(blank(),saved);
  assert.deepEqual(plan.layout,sample().layout);
  assert.deepEqual(plan.groups,sample().groups);
  assert.deepEqual(plan.feeds,sample().feeds);
  assert.deepEqual(plan.changed,{topMetric:'forks'});
  assert.equal(plan.updated,true);
  assert.equal(api.plan(sample(),saved).updated,false);
  assert.deepEqual(decode(api.create(blank(),tools,'Empty')).layout,[]);
});
test('module shares carry exactly their dependencies, while a hidden source may also be shared on its own',()=>{
  const data=api.create(sample(),tools,'Solo',[g]);
  assert.deepEqual(data.layout,[{id:g,full:true}]);
  assert.deepEqual(data.feeds,[feed(a,'first')]);
  assert.deepEqual(data.metrics,{});
  assert.deepEqual(decode(data),data);
  const hidden=api.create(sample(),tools,'Hidden',[b]);
  assert.deepEqual(hidden.layout,[{id:b}]);
  assert.deepEqual(hidden.groups,[]);
  assert.throws(()=>api.create(sample(),tools,'No modules',[]),/empty/);
  assert.throws(()=>api.create(sample(),tools,' '),/name/);
});
test('append remaps colliding IDs once, including route sources, while replace only changes layout',()=>{
  const current=sample(),before=structuredClone(current);
  current.feeds[0]=feed(a,'different');
  current.layout=[{id:'favorites'},{id:'top'}];
  current.view.topMetric='stars';
  const data=packet(),next=api.plan(current,data);
  assert.equal(next.feeds.length,3);
  assert.equal(next.groups.length,2);
  assert.deepEqual(next.layout.slice(0,2),current.layout);
  assert.deepEqual(next.changed,{});
  assert.equal(next.layout.at(-1).id,next.groups[1].id);
  assert.notEqual(next.groups[1].id,g);
  assert.notEqual(next.feeds[2].id,a);
  assert.deepEqual(next.groups[1].members,[next.feeds[2].id]);
  assert.equal(next.groups[1].routes[0].source,next.feeds[2].id);
  assert.equal(api.plan({...next,view:current.view},data).updated,false);
  const replace=api.plan(current,data,true);
  assert.deepEqual(replace.layout.slice(0,2),before.layout.slice(0,2));
  assert.deepEqual(replace.changed,{topMetric:'forks'});
  assert.deepEqual(replace.feeds[0],current.feeds[0]);
  assert.deepEqual(current.groups,before.groups);
  assert.deepEqual(data,packet());
});
test('matching content under another ID is reused and distinct copies in a single template stay selectable',()=>{
  const state=sample();
  const existing={...blank(),feeds:[{...state.feeds[0],id:'feed-ffffffff'}]};
  state.feeds[1]={...state.feeds[0],id:b};
  const next=api.plan(existing,decode(api.create(state,tools,'Two')));
  assert.equal(next.feeds.length,2);
  assert.equal(next.groups[0].routes[0].source,'feed-ffffffff');
  assert.equal(next.feeds[1].id,b);
  const old={...blank(),feeds:[{id:a,kind:'json',url:'bad'}]};
  assert.equal(api.plan(old,packet()).feeds.length,3);
});
test('templates reject unsupported shapes, unsafe sources, unrecognized rules and oversized documents',()=>{
  assert.throws(()=>api.parse('bad',tools),/json/);
  assert.throws(()=>api.parse('界'.repeat(api.maxBytes/2),tools),/large/);
  assert.throws(()=>decode(null),/version/);
  for(const mutate of [
    d=>d.schema++,d=>d.title='',d=>d.metrics.top='total',d=>d.metrics.watch='stars',
    d=>d.layout.push({id:'settings'}),d=>d.layout[0].items=['unknown'],d=>d.layout[1].title='a'.repeat(25),
    d=>d.feeds.push(d.feeds[0]),d=>d.groups[0].routes[0].source=b,d=>d.groups[0].members=['feed-ffffffff'],
    d=>d.groups[0].members.push(a),d=>d.groups[0].routes[0].field='script',
    d=>d.groups[0].routes[0].include='a'.repeat(161),d=>d.feeds[0].rules.title='constructor',
    d=>d.feeds[0].url='https://127.0.0.1/test',d=>d.feeds[0].url='https://site.test/a?access_token=hidden',
    d=>d.feeds[0].url='https://site.test/a?X-Amz-Signature=value',d=>d.feeds[0].url='javascript:void(0)',
    d=>d.feeds[0].url='https://u:p@example.org/',d=>d.feeds[0].headers={},d=>d.layout[0].action='script',
    d=>d.hidden=true,d=>d.groups=null,d=>d.feeds=Array(13).fill(d.feeds[0]),
    d=>d.title='Bearer '+'a'.repeat(24),d=>d.groups[0].title='',d=>d.groups[0].routes[0].name='All'
  ]){
    const data=packet();mutate(data);
    assert.throws(()=>decode(data),String(mutate));
  }
  assert.throws(()=>api.parse(JSON.stringify(packet()).replace('{','{"__proto__":{},'),tools),/invalid/);
});
test('capacity failures do not evict existing modules or mutate configuration',()=>{
  const current=blank();
  current.feeds=Array.from({length:12},(_,i)=>feed('feed-'+String(i).padStart(8,'0'),'source'+i));
  const before=structuredClone(current);
  assert.throws(()=>api.plan(current,packet(),true),/capacity/);
  assert.deepEqual(current,before);
});

test('append preserves local source presentation and edited group rules without creating copies',()=>{
  const saved=sample();
  Object.assign(saved.feeds[0],{title:'My local name',limit:1,sort:'value',mode:'cards',minutes:0});
  Object.assign(saved.groups[0],{title:'Mine',limit:40,include:'local',mode:'cards'});
  saved.groups[0].routes[0].include='mine';
  const before=structuredClone(saved);
  const next=api.plan(saved,packet());
  assert.equal(next.updated,false);
  assert.deepEqual(next.layout,before.layout);
  assert.deepEqual(next.feeds,before.feeds);
  assert.deepEqual(next.groups,before.groups);
  assert.deepEqual(saved,before);
  const replace=api.plan(saved,packet(),true);
  assert.equal(replace.updated,true);
  assert.equal(replace.feeds.length,3);
  assert.equal(replace.groups.length,2);
  assert.deepEqual(replace.feeds[0],before.feeds[0]);
  assert.deepEqual(replace.groups[0],before.groups[0]);
  assert.equal(replace.groups[1].routes[0].source,replace.feeds[2].id);
  assert.equal(api.plan({...replace,view:saved.view},packet(),true).updated,false);
});
test('a renamed source with a different ID satisfies append at capacity and all route references follow it',()=>{
  const feeds=Array.from({length:12},(_,i)=>feed('feed-'+String(i+20).padStart(8,'0'),'local'+i));
  feeds[0]={...feeds[0],url:sample().feeds[0].url,minutes:0};
  const current={...blank(),feeds};
  const shared=api.create(sample(),tools,'Group only',[g]);
  const next=api.plan(current,shared);
  assert.equal(next.feeds.length,12);
  assert.equal(next.groups[0].members[0],feeds[0].id);
  assert.equal(next.groups[0].routes[0].source,feeds[0].id);
  assert.equal(api.plan({...next,view:{}},shared).updated,false);
});
test('same address with changed parsing stays distinct and one-to-one matching protects intentional copies',()=>{
  const current=sample();
  current.feeds[0].rules.title='different';
  const result=api.plan(current,packet());
  assert.equal(result.feeds.length,3);
  assert.equal(result.groups.length,2);
  assert.equal(result.groups[1].routes[0].source,result.feeds[2].id);
  const local=sample();
  local.feeds[1]={...local.feeds[0],id:b,title:'Other',minutes:15};
  const shared=api.create(local,tools,'Copy pair');
  shared.feeds.reverse();
  shared.feeds[0].title='Renamed in another browser';
  const next=api.plan(local,shared);
  assert.equal(next.updated,false);
  assert.equal(next.groups.length,1);
  assert.equal(next.groups[0].routes[0].source,a);
});
test('different group identities on the same feeds can carry distinct routes',()=>{
  const shared=packet();
  shared.groups[0].id=shared.layout.at(-1).id='group-11223344';
  shared.groups[0].routes[0].name='Other route';
  const result=api.plan(sample(),shared);
  assert.equal(result.feeds.length,2);
  assert.equal(result.groups.length,2);
  assert.equal(result.groups[1].routes[0].name,'Other route');
  assert.equal(result.groups[1].routes[0].source,a);
});
