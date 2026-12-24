import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/workspace.js';
import '../extension/feed-core.js';
import '../extension/feed-format.js';
import '../extension/feed-groups.js';

const a='feed-12345678',b='feed-abcdef01',id='group-12345678',now=Date.UTC(2026,11,24);
const feeds=[{id:a,url:'https://one.example.org/news',title:'A'},{id:b,url:'https://two.example.org/feed',title:''}];
const group=options=>GPFeedGroups.normalize({id,title:'News',members:[a,b],...options},feeds);
const row=(title,link='',value='',time=null,summary='')=>({title,link,value,time,summary});
const data=(left,right)=>new Map([[a,{feed:feeds[0],rows:left}],[b,{feed:feeds[1],rows:right}]]);
const titles=rows=>rows.map(r=>r.title);
const states=data([row('AI tools','https://one.example.org/?z=1&utm_source=a&v=3#section','10',now-60000,'图形'),
  row('Web','https://b.example.org','0',now-86400000),row('Tool box')],
  [row('Guide','https://one.example.org/?v=3&z=1','70',now,'AI 工具'),row('ＷＥＢ','https://c.example.org','2',now-3600000)]);
const merge=(opts={},route=-1,items=states)=>GPFeedGroups.merge(group(opts),items,route,now);
test('group schema only permits valid source references, bounded options and local routes',()=>{
  assert.equal(GPWorkspace.isGroup('group-<script>'),false);
  assert.equal(GPWorkspace.isGroup(a),false);
  assert.deepEqual(group({members:[a,a,b]}).members,[a,b]);
  assert.equal(group({sort:'eval'}).sort,'date');
  assert.equal(group({}).showSource,true);
  for(const bad of [{id:a},{title:' '},{members:null},{members:[]},{members:[id]},{members:['feed-aabbccdd']},
    {hours:-1},{hours:8761},{min:'none'},{limit:'1.5'},{limit:51},{limit:''},{routes:{}},{routes:Array(9).fill(null)},
    {routes:[{}]},{routes:[{name:'全部',source:a}]},{routes:[{name:'Other',source:b}]},
    {include:'a,b,c,d,e,f,g,h,i,j,k,l,m'},{routes:[{name:'Foo',include:'a'},{name:'Ｆｏｏ',include:'b'}]},
    {routes:[{name:'miss',source:'feed-aabbccdd'}]},{routes:[{name:'empty',include:'，,'}]}])assert.throws(()=>group(bad));
  const saved=GPWorkspace.normalize([{id,full:true},{id},{id:a}],[],feeds,[group()]);
  assert.deepEqual(saved,[{id,full:true},{id:a}]);
  assert.deepEqual(GPWorkspace.sources(saved),[]);
  assert.equal(GPWorkspace.definition(id).icon,'folder');
  assert.deepEqual(GPWorkspace.normalize([{id},{id:a}],[],feeds),[{id:a}]);
});
test('routing supports per-source rules, field scoping, first match, multi-match and unmatched rows',()=>{
  const routes=[{name:'AI',include:'ai'},{name:'News',source:b},{name:'Blog',field:'host',include:'one.example.org'}];
  assert.deepEqual(titles(merge({routes},0)),['Guide']);
  assert.deepEqual(titles(merge({routes},1)),['Guide','ＷＥＢ']);
  assert.deepEqual(titles(merge({routes,routing:'first'},1)),['ＷＥＢ']);
  assert.deepEqual(titles(merge({routes,field:'title',exclude:'guide'},2)),['AI tools']);
  assert.deepEqual(titles(merge({routes},3)),['Web','Tool box']);
  assert.deepEqual(titles(merge({routes},4)),[]);
  assert.deepEqual(titles(merge({routes,include:'Web,图形',exclude:'Tools'},0)),[]);
});
test('merge filters before limiting and deduplicates sorted rows without changing titles or URLs',()=>{
  assert.deepEqual(titles(merge()),['Guide','ＷＥＢ','Web','Tool box']);
  assert.deepEqual(titles(merge({sort:'source',dedupe:'either'})),['AI tools','Web','Tool box']);
  assert.equal(merge({sort:'source'})[0].link,states.get(a).rows[0].link);
  assert.deepEqual(titles(merge({sort:'mix',dedupe:'none'})),['AI tools','Guide','Web','ＷＥＢ','Tool box']);
  assert.deepEqual(titles(merge({sort:'value',dedupe:'title'})),['Guide','AI tools','ＷＥＢ','Tool box']);
  assert.deepEqual(titles(merge({sort:'source',members:[b,a],limit:1})),['Guide']);
  assert.deepEqual(titles(merge({include:'工具，AI',match:'all',dedupe:'none'})),['Guide']);
  assert.deepEqual(titles(merge({field:'summary',include:'图形、工具',exclude:'AI'})),['AI tools']);
  assert.deepEqual(titles(merge({min:'0',hours:24})),['Guide','ＷＥＢ','Web']);
  assert.deepEqual(titles(merge({min:'1',hours:1,dedupe:'none'})),['Guide','AI tools','ＷＥＢ']);
  assert.equal(merge()[0].source,'two.example.org');
  assert.equal(merge({showSource:false})[0].source,'');
  assert.deepEqual(merge({},-1,new Map()),[]);
  assert.deepEqual(merge({include:'(.*)+'}),[]);
  assert.equal(states.get(a).rows[0].source,undefined);
});
test('missing keys never collide, content IDs and hash routes remain distinct',()=>{
  const rows=[row('','bad link','3'),row('','','4'),row('','','2'),
    ...['/p?id=1','/p?id=2','/p?id=1&gclid=abc','/#/one','/#/two'].map(p=>row('','https://x.example'+p,'2'))];
  assert.equal(merge({dedupe:'either'},-1,data(rows,[])).length,7);
});
test('an independent source limit or metric does not truncate records for the group',()=>{
  const feed=GPFeeds.normalize({...feeds[0],kind:'json',limit:1,mode:'number'});
  const rows=GPFeedFormat.records(feed,JSON.stringify([{title:'lead',score:0},{title:'match'},{title:'latest',score:4}]));
  assert.equal(GPFeedFormat.select(feed,rows)[0].value,'0');
  assert.throws(()=>GPFeedFormat.select(feed,[rows[1]]),{code:'fields'});
  assert.equal(GPFeedFormat.select({...feed,sort:'value'},rows)[0].value,'4');
  assert.deepEqual(titles(merge({include:'match',limit:1},-1,data(rows,[]))),['match']);
  assert.deepEqual(titles(rows),['lead','match','latest']);
});

test('mounted routes reuse only the three most recent results and invalidate on any dependency change',()=>{
  const g=group({routes:[{name:'Tools',include:'tools'},{name:'Guide',include:'guide'}]});
  const project=GPFeedGroups.projector(g);
  const inputs=data([...states.get(a).rows],[...states.get(b).rows]);
  const initial=project(inputs);
  const tools=project(inputs,0);
  assert.deepEqual(tools,GPFeedGroups.merge(g,inputs,0));
  project(inputs,1);
  assert.equal(project(inputs),initial);
  project(inputs,2);
  assert.notEqual(project(inputs,0),tools);
  inputs.get(a).feed={...feeds[0],title:'Edited'};
  assert.equal(project(inputs,0)[0].source,'Edited');
  inputs.get(a).rows=[row('Different tools')];
  assert.deepEqual(titles(project(inputs,0)),['Different tools']);
  inputs.delete(a);
  assert.deepEqual(project(inputs,0),[]);
  inputs.set(a,states.get(a));
  assert.deepEqual(project(inputs,0),tools);
});
test('sliding windows update at expiry and admit future entries only when their time arrives',()=>{
  const project=GPFeedGroups.projector(group({hours:1}));
  const inputs=data([row('Start','','',now),row('Next','','',now+3600001)],[]);
  assert.deepEqual(titles(project(inputs,-1,now)),['Start']);
  assert.deepEqual(titles(project(inputs,-1,now+3600001)),['Next']);
  assert.deepEqual(titles(project(inputs,-1,now+7200002)),[]);
});
