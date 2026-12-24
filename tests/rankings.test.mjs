import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/rankings.js';
const now=Date.parse('2026-12-24T08:00:00Z');
function body(){
  return {schema:1,coverage:'observed-public-events',globalComplete:false,timeZone:'Asia/Shanghai',
    startedAt:'2026-12-23T17:09:48Z',generatedAt:new Date(now).toISOString(),collectedThrough:'2026-12-24T07:00:00Z',
    ingestedHours:10,minuteGapHours:[],periods:Object.fromEntries(['daily','weekly','monthly'].map((p,i)=>[
      p,{start:i===0?'2026-12-23T16:00:00Z':i===1?'2026-12-20T16:00:00Z':'2026-11-30T16:00:00Z',
        partial:true,stars:[['1','small/new',7,1]],forks:[['1','small/new',7,1]]}]))};
}
function harness(reply=()=>Response.json(body()),options={}){
  const data={};let calls=0,time=now;const requests=[];
  const storage={get:async()=>data,set:async v=>Object.assign(data,structuredClone(v)),remove:async k=>delete data[k]};
  const service=GitRankings.create({storage,request:async(u,o)=>{calls++;requests.push({u,o});return reply(u,o);},
    clock:()=>time,...options});
  return {service,data,requests,get calls(){return calls;},tick:n=>time+=n};
}
const spec={period:'daily',metric:'stars',limit:50};
test('clearing a pending event snapshot cannot repopulate or evict the replacement',async()=>{
  const gate=Promise.withResolvers(), started=Promise.withResolvers();
  const h=harness(()=>{
    if (h.calls>1) return Response.json(body());
    started.resolve();
    return gate.promise;
  });
  const first=h.service.query(spec);
  await started.promise;
  await h.service.clear();
  assert.equal((await h.service.query(spec)).items[0].delta,7);
  gate.resolve(new Response(null,{status:404}));
  await assert.rejects(first,{code:'changed'});
  assert.equal((await h.service.query(spec)).items[0].delta,7);
  assert(h.data[GitRankings.key].body);
  assert.equal(h.calls,2);
});
test('event planning is separate from search and filters, shares top/list and respects the configured count',()=>{
  const top=GP.boardPlan({area:'top',count:53});
  const list=GP.boardPlan({area:'list',count:53});
  assert.equal(top.key,list.key);assert.equal(top.spec.limit,53);assert(!top.trending);
  for (const change of [{area:'apps'},{area:'watch'},{period:'all'},{keyword:'AI'},{category:'web'},{language:'Go'}])
    assert(!GP.boardPlan({area:'top',...change}).spec.events);
});
test('six event boards share one cache and never substitute totals or snapshots',async()=>{
  const h=harness();
  const [a,b]=await Promise.all([h.service.query(spec),h.service.query({...spec,metric:'forks'})]);
  assert.equal(h.calls,1);assert.equal(a.source,'events');assert.equal(a.items[0].stars,null);
  assert.equal(a.items[0].delta,7);assert.equal(b.items[0].delta,1);
  assert.equal(a.items[0].origins.stars,'event-partial');
  const projected=GP.project(a,spec,now,{date:GP.day(now),rows:{'small/new':[999,888,0,0,now+1]}},
    new Map([['daily:small/new',{ts:now,stars:777,forks:666}]]));
  assert.equal(projected.items[0].delta,7);
  assert.equal((await h.service.query({...spec,period:'weekly'})).items[0].delta,7);
  assert.equal(h.calls,1);assert.equal(Object.keys(h.data).length,1);
  assert.equal(h.requests[0].o.credentials,'omit');assert(!h.requests[0].o.headers?.Authorization);
  await h.service.query(spec,true);assert.equal(h.calls,1);
  h.tick(1800001);await h.service.query(spec);assert.equal(h.calls,2);
  await h.service.clear();assert.equal(Object.keys(h.data).length,0);
});
test('unpublished or uncollected dates stay preparing without invented zeros or fallback',async()=>{
  const h=harness(()=>new Response('',{status:404}));
  const r=await h.service.query(spec);assert.deepEqual(r.items,[]);assert.equal(r.eventStatus,'preparing');
  await h.service.query(spec);assert.equal(h.calls,1);
  const old=body();old.periods.daily.start='2026-12-22T16:00:00Z';
  assert.deepEqual((await harness(()=>Response.json(old)).service.query(spec)).items,[]);
  await assert.rejects(h.service.query({...spec,period:'all'}));
});
test('invalid ordering, duplicates, oversized responses and unsupported source claims fail',async()=>{
  const invalid=[{...body(),globalComplete:true},{...body(),schema:2},
    {...body(),generatedAt:'2999-01-01T00:00:00Z'},{...body(),timeZone:'UTC'},{...body(),ingestedHours:-1}];
  for(const rows of [[['1','bad/name/path',1,0]],[['1','a/b',1,0],['2','a/b',1,0]],
    [['1','a/b',1,0],['2','a/c',3,0]],[['1','a/b',-1,0]]]){
    const b=body();b.periods.daily.stars=rows;invalid.push(b);
  }
  for(const b of invalid)await assert.rejects(harness(()=>Response.json(b)).service.query(spec));
  await assert.rejects(harness(()=>new Response('x'.repeat(2097153))).service.query(spec));
  await assert.rejects(harness(()=>new Response('',{status:500})).service.query(spec));
});
test('known results survive failures, strict periods stay partial and cross-day data expires',async()=>{
  let fail=false;
  const h=harness(()=>{if(fail)throw Error('offline');return Response.json(body());});
  await h.service.query(spec);h.tick(1800001);fail=true;
  const r=await h.service.query(spec);assert(r.stale);assert.equal(r.items[0].delta,7);
  assert.equal(GP.project(r,{...spec,strictGrowth:true},now).items[0].delta,null);
  assert(!GP.fresh(r,{refreshMinutes:60},now+86400000));
  const t=harness((u,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')))),{timeout:5});
  await assert.rejects(t.service.query(spec));
});
test('cold failures are cooled down and cross-midnight event projections do not reuse another provider date',async()=>{
  const h=harness(()=>new Response('',{status:429}));
  await assert.rejects(h.service.query(spec));
  await assert.rejects(h.service.query(spec,true));
  assert.equal(h.calls,1);
  h.tick(300001);await assert.rejects(h.service.query(spec));assert.equal(h.calls,2);
  assert(!GP.fresh(undefined,{refreshMinutes:10},now));
  const good=await harness().service.query(spec);
  assert.equal(GP.project(good,spec,now+86400000).items[0].delta,null);
});
test('an old daily partition cannot hide still-valid weekly and monthly counts',async()=>{
  const h=harness();h.tick(86400000);
  const weekly=await h.service.query({...spec,period:'weekly'});
  assert.equal(weekly.items[0].delta,7);assert(weekly.stale);assert.equal(weekly.warning,'events-lag');
  assert.equal((await h.service.query({...spec,period:'monthly'})).items[0].delta,7);
  const daily=await h.service.query(spec);assert.equal(daily.items.length,0);assert.equal(daily.eventStatus,'delayed');
  assert.equal(h.calls,1);
  h.tick(4*86400000);
  assert.equal((await h.service.query({...spec,period:'weekly'})).items.length,0);
});
test('empty bootstrap caches expire after one minute and old empty feeds show a delay',async()=>{
  let live=body();live.ingestedHours=0;live.collectedThrough=null;
  live.periods=Object.fromEntries(Object.entries(live.periods).map(([p,v])=>[p,{...v,stars:[],forks:[]}]));
  const h=harness(()=>Response.json(live));
  assert.equal((await h.service.query(spec)).eventStatus,'preparing');
  h.tick(61000);live=body();
  assert.equal((await h.service.query(spec)).items.length,1);assert.equal(h.calls,2);
  const stale=body();stale.ingestedHours=0;stale.collectedThrough=null;stale.generatedAt=new Date(now-4*3600000).toISOString();
  const r=await harness(()=>Response.json(stale)).service.query(spec);
  assert.equal(r.eventStatus,'delayed');assert.equal(r.warning,'events-lag');assert(r.stale);
});
test('an old installed cache is revalidated once without adding storage keys or touching the library',async()=>{
  const h=harness();
  h.data[GitRankings.key]={at:now,body:body()};
  h.data.library=['keep-me'];
  assert.equal((await h.service.query(spec)).items.length,1);
  assert.equal(h.calls,1);assert.equal(h.data[GitRankings.key].format,2);
  await h.service.query(spec);assert.equal(h.calls,1);
  assert.deepEqual(h.data.library,['keep-me']);
  assert.equal(Object.keys(h.data).length,2);
});
