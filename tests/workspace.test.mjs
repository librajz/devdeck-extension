import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/workspace.js';

const {defaults,normalize,sources,rows,move}=GPWorkspace;
const tools=['json','time','ip'];
test('default dashboard is a fresh copy with paired boards and stable source order',()=>{
  const a=defaults();
  assert.deepEqual(normalize(undefined,tools),a);
  assert.deepEqual(rows(a).map(row=>row.map(x=>x.id)),[['summary'],['top','watch'],['list']]);
  assert.deepEqual(sources(a),['top','watch','list']);
  a[1].full=true;
  assert.equal(rows(a).length,4);
  assert.equal(rows(defaults()).length,3);
  assert.deepEqual(rows([{id:'tools'},{id:'watch'},{id:'top'}]).map(r=>r.length),[1,2]);
  assert.deepEqual(rows([{id:'tools'},{id:'favorites'}]).map(r=>r.length),[2]);
});
test('bad schemas, removed modules, repeated ids and unsupported options never enter the layout',()=>{
  for(const data of [true,{},null,['watch'],[{id:'../remote'}]])assert.deepEqual(normalize(data,tools),defaults());
  const raw=[null,{id:'top',title:' A   B ',full:true,secret:'test'},{id:'top'},{id:'watch',full:1},
    {id:'summary',title:'ignored',items:[]},{id:'favorites',sort:'stars',limit:5},{id:'list',full:true},
    {id:'tools',items:['json','javascript','json']}];
  const copy=structuredClone(raw);
  assert.deepEqual(normalize(raw,tools),[{id:'top',title:'A B',full:true},{id:'watch'},
    {id:'summary'},{id:'favorites',sort:'stars',limit:5},{id:'list'},{id:'tools',items:['json']}]);
  assert.deepEqual(raw,copy);
  assert.deepEqual(normalize([{id:'favorites',limit:-1},{id:'tools',items:tools}],tools),[{id:'favorites'},{id:'tools'}]);
});
test('local-only, empty and temporary search workspaces fetch only actual dependencies',()=>{
  const local=[{id:'favorites'},{id:'tools'},{id:'summary',items:['saved']}];
  assert.deepEqual(sources(local),[]);
  assert.deepEqual(sources(local,true),['list']);
  assert.deepEqual(sources(normalize([],tools)),[]);
  assert.deepEqual(sources([{id:'summary'},{id:'watch'}]),['top','watch']);
  assert.deepEqual(sources([{id:'top'},{id:'summary'}]),['top']);
  assert.deepEqual(rows([]),[]);
});
test('reordering retains module identity and rejects invalid drops',()=>{
  const list=defaults(),item=list[0];
  for(const args of [[-1,1],[8,0],[0,-1],[1,8],[1,1],[0.5,2],[0,null]])assert.equal(move(list,...args),false);
  assert(move(list,0,3));assert.equal(list.at(-1),item);
  assert(move(list,3,0));assert.deepEqual(list,defaults());
});
