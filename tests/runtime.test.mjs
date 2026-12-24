import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';

test('only packaged declarations with unique stable ids and compatible APIs resolve',()=>{
  for (const path of ['../x.js','https://example.org/tool.js','data:text/javascript,','//host/tool.js'])
    assert.throws(()=>GPRuntime.bundle(path,'External'),/Invalid bundle/);
  const registry=GPRuntime.registry([{id:'events'},{id:'code-2',api:1}]);
  assert.equal(registry.list[0],registry.get('events'));
  assert.equal(registry.get('code-2').api,1);
  assert.throws(()=>registry.get('toString'),{code:'unsupported'});
  assert.throws(()=>registry.list.push({}),TypeError);
  assert.throws(()=>{registry.get('events').id='other';},TypeError);
  for (const id of ['','../a',3,'a.js','A','/','foo bar'])
    assert.throws(()=>GPRuntime.registry([{id}]),/declaration/);
  assert.throws(()=>GPRuntime.registry([{id:'a'},{id:'a'}]),/declaration/);
  assert.throws(()=>GPRuntime.registry([{id:'a',api:2}]),/declaration/);
});

test('in-flight operations share a result and can retry after clear or error',async()=>{
  let idle=0;
  const group=GPRuntime.flights(()=>idle++);
  const old=Promise.withResolvers(),next=Promise.withResolvers();
  const a=group.run('q',()=>old.promise);
  assert.equal(group.run('q',assert.fail),a);
  group.clear();
  const b=group.run('q',()=>next.promise);
  old.resolve(3);
  assert.equal(await a,3);
  assert(group.has('q'));
  assert.equal(group.run('q',assert.fail),b);
  next.reject(new Error('failed'));
  await assert.rejects(b,/failed/);
  assert(!group.has('q'));
  assert.equal(idle,1);
  assert.equal(await group.run('q',async()=>5),5);
  assert.equal(idle,2);
});
