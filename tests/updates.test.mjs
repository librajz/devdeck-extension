import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/updates.js';
const {create,newer,version}=globalThis.GitUpdates;
function setup(reply,config={}) {
  let at=100000000,calls=0;
  const data={},requests=[];
  const storage={get:async()=>structuredClone(data),set:async x=>Object.assign(data,x)};
  const body={tag_name:'v5.1.0',html_url:'https://github.com/librajz/gitpulse-extension/releases/tag/v5.1.0'};
  const service=create({storage,current:'5.0.0',clock:()=>at,request:async(url,options)=>{
    calls++;requests.push({url,options});return reply?reply(url,options):Response.json(body);
  },...config});
  return {service,data,requests,storage,body,get calls(){return calls;},advance:n=>{at+=n;}};
}
test('release versions compare numerically and reject prereleases and invalid Chrome versions',()=>{
  assert(newer('v5.10.0','5.9.0'));
  assert(newer('5.0.0.1','5.0.0'));
  assert(!newer('5.0.0','5.0.0.0'));
  assert(!newer('4.99.0','5.0.0'));
  for(const v of ['',null,'5.0','5.0.0-beta','65536.0.0','NaN.0.0']) assert.equal(version(v),null);
  assert(!newer('oops','5.0.0'));
  assert.throws(()=>create({current:'invalid',repo:'a/b'}));
  assert.throws(()=>create({current:'5.0.0',repo:'https://other.test'}));
});
test('release checks deduplicate, cache one record and send no credentials',async()=>{
  const a=setup();
  const [x,y]=await Promise.all([a.service.check(),a.service.check()]);
  assert.equal(a.calls,1);assert.deepEqual(x,y);
  assert.equal(x.current,'5.0.0');assert.equal(x.latest,'5.1.0');assert(x.available);
  assert.equal(new URL(a.requests[0].url).host,'api.github.com');
  assert(!a.requests[0].options.headers.Authorization);
  await a.service.check(true);assert.equal(a.calls,1);
  a.advance(61000);await a.service.check(true);assert.equal(a.calls,2);
  await a.service.check();assert.equal(a.calls,2);
  assert.equal(Object.keys(a.data).length,1);
  a.advance(86400001);await a.service.check();assert.equal(a.calls,3);
});
test('1.0 release sequence discards the legacy preview cache without adding another stored record',async()=>{
  const a=setup(()=>Response.json({tag_name:'v1.0.0',html_url:'https://github.com/librajz/gitpulse-extension/releases/tag/v1.0.0'}),{current:'1.0.0'});
  a.data['gitpulse.releases.v1']={repo:'librajz/gitpulse-extension',at:100000000,status:'ok',latest:'5.0.0'};
  const result=await a.service.check();
  assert.equal(a.calls,1);assert.equal(result.latest,'1.0.0');assert(!result.available);
  assert.equal(Object.keys(a.data).length,1);assert.equal(a.data['gitpulse.releases.v1'].schema,2);
});
test('no release and current versions are valid states, not installation attempts',async()=>{
  const a=setup(()=>new Response('',{status:404}));
  const x=await a.service.check();assert.equal(x.status,'unpublished');assert(!x.available);
  await a.service.check();assert.equal(a.calls,1);
  const b=setup(()=>Response.json({tag_name:'v5.0.0',html_url:'https://github.com/librajz/gitpulse-extension/releases/tag/v5.0.0'}));
  assert(!(await b.service.check()).available);
});
test('release failures retain known release, respect cooldown and retry after expiry',async()=>{
  let fail=false;
  const a=setup(()=>{if(fail)throw {code:'rate',until:103000000};return Response.json(a.body);});
  await a.service.check();fail=true;a.advance(86400001);
  const x=await a.service.check();
  assert.equal(x.status,'rate');assert(x.available);
  assert.equal(x.latest,'5.1.0');
  await a.service.check(true);assert.equal(a.calls,2);
  a.advance(900001);fail=false;
  assert.equal((await a.service.check()).status,'ok');assert.equal(a.calls,3);
});
test('invalid, excessive, draft and foreign release responses never become update links',async()=>{
  for(const reply of [
    ()=>Response.json({tag_name:'v8.0.0',html_url:'https://evil.test/releases'}),
    ()=>Response.json({tag_name:'v8.0.0',html_url:'https://github.com/librajz/gitpulse-extension/releases/tag/v8',prerelease:true}),
    ()=>new Response('bad JSON'),
    ()=>new Response('x'.repeat(262145)),
    ()=>new Response('',{status:500}),
    ()=>new Response('',{status:429}),
  ]){
    const a=setup(reply),x=await a.service.check();
    assert(['error','rate'].includes(x.status));assert(!x.available);
    assert.equal(x.url,'https://github.com/librajz/gitpulse-extension/releases');
    await a.service.check();assert.equal(a.calls,1);
  }
});
test('timeouts abort, future and foreign caches are ignored, storage failures surface',async()=>{
  const a=setup((u,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')))),{timeout:5});
  assert.equal((await a.service.check()).status,'error');
  for(const saved of [{repo:'librajz/gitpulse-extension',at:Infinity},{repo:'other/project',at:1}]){
    const b=setup();b.data['gitpulse.releases.v1']=saved;
    assert.equal((await b.service.check()).status,'ok');assert.equal(b.calls,1);
  }
  const c=setup(undefined,{storage:{get:async()=>({}),set:async()=>{throw Error('quota');}}});
  await assert.rejects(c.service.check(),/quota/);
});
