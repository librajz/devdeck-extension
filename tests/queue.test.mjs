import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/transport.js';
import '../extension/data.js';

function harness(reply=()=>Response.json({}),seed={}) {
 let now=100000,active=0,peak=0;
 const calls=[],pauses=[],data=structuredClone(seed);
 const storage={get:async key=>({[key]:data[key]}),set:async value=>Object.assign(data,structuredClone(value))};
 const options={storage,clock:()=>now,pause:async ms=>{pauses.push(ms);now+=ms;},
  request:async (url,init)=>{
   active++;peak=Math.max(peak,active);calls.push({url,at:now});
   try {return await reply(url,init,calls.length);} finally {active--;}
  }};
 return {data,calls,pauses,build:()=>GitData.queue(options),tick:n=>now+=n,get peak(){return peak}};
}
const url='https://api.github.com/search/repositories?q=test';
test('shared transport serializes searches and timestamp reads, persists spacing and bypasses non-API requests',async()=>{
 const h=harness(),request=h.build();
 await Promise.all([request(url),request('https://api.github.com/repos/a/b/forks'),request(url)]);
 assert.equal(h.peak,1);
 assert.deepEqual(h.calls.map(c=>c.at),[100000,101000,102000]);
 assert.deepEqual(h.pauses,[1000,1000]);
 assert.deepEqual(Object.keys(h.data),[GP.keys.budget+'.transport']);
 await h.build()(url);
 assert.equal(h.calls[3].at,103000);
 await request('https://github.com/trending');
 assert.equal(h.calls[4].at,103000);
});
test('secondary cooldown stops all API work, survives restart, doubles on repeat and resets after success',async()=>{
 const h=harness((u,o,n)=>n<=2?Response.json({message:'You have exceeded a secondary rate limit.'},
  {status:403,headers:{'x-ratelimit-remaining':'7'}}):Response.json({}));
 const request=h.build();
 await assert.rejects(request(url),{code:'rate',until:160000});
 await assert.rejects(h.build()('https://api.github.com/repos/a/b/forks'),{code:'rate'});
 assert.equal(h.calls.length,1);
 h.tick(60001);
 await assert.rejects(request(url),{code:'rate',until:280001});
 h.tick(120001);
 await request(url);
 assert.equal(h.data[GP.keys.budget+'.transport'].strikes,0);
});
test('server retry-after and primary reset are respected even while other tasks are queued',async()=>{
 for(const headers of [{'retry-after':'120'},{'x-ratelimit-remaining':'0','x-ratelimit-reset':'220'}]){
  const h=harness(()=>new Response('',{status:429,headers}));
  const r=h.build();
  const jobs=await Promise.allSettled([r(url),r(url)]);
  assert(jobs.every(j=>j.status==='rejected'&&j.reason.until>=220000));
  assert.equal(h.calls.length,1);
 }
});
test('an aborted queued operation is never sent and ordinary 403 errors stay permission errors',async()=>{
 const h=harness(()=>new Response('',{status:403})),r=h.build(),c=new AbortController();
 c.abort();
 await assert.rejects(r(url,{signal:c.signal}),{code:'timeout'});
 assert.equal(h.calls.length,0);
 assert.equal((await r(url)).status,403);
 assert.equal((await r(url)).status,403);
 assert(!h.data[GP.keys.budget+'.transport'].until);
});
test('successful last quota response is delivered while later work waits for reset and network errors release the queue',async()=>{
 const h=harness(()=>Response.json({},{headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset':'220'}}));
 const r=h.build();
 assert((await r(url)).ok);
 await assert.rejects(r(url),{code:'rate'});
 assert((await r('https://api.github.com/repos/a/b')).ok);
 const network=harness((u,o,n)=>{if(n===1)throw new TypeError('offline');return Response.json({});});
 const q=network.build();
 await assert.rejects(q(url),TypeError);
 assert((await q(url)).ok);
 assert.equal(network.calls.length,2);
});
