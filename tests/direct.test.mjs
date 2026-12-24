import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/transport.js';
import '../extension/data.js';
import '../extension/direct.js';

const now=new Date(2026,11,20,16).getTime();
const at=days=>new Date(GP.shift(now,-days)-60000).toISOString();
const stars=days=>days.map(d=>({starred_at:at(d)}));
const forks=days=>days.map(d=>({created_at:at(d)}));
const sample=(name,stars=7)=>({fullName:name,stars,forks:31,growth:{daily:{stars:555,forks:765}},series:[1,stars]});
const result=(...items)=>({items,ts:now,source:'search'});
const item=sample('a/b');
const base=result(item);
function harness(fn,token='') {
  const data={[GP.keys.settings]:{githubToken:token}};
  const calls=[];
  const storage={
    get:async keys=>structuredClone(Object.fromEntries([keys].flat().map(k=>[k,data[k]]))),
    set:async values=>Object.assign(data,structuredClone(values)),
    remove:async key=>delete data[key]
  };
  let time=now;
  const build=()=>GitDirect.create({storage,clock:()=>time,timeout:100,request:async(url,opts)=>{
    calls.push({url,opts});
    return fn(url,opts,calls.length);
  }});
  return {service:build(),calls,data,build,tick:ms=>time+=ms};
}
test('a first-use, snapshot-free query reads timestamps and ranks each metric independently',async()=>{
  const h=harness(url=>{
    const one=url.includes('a/b');
    return Response.json(url.includes('stargazers')?stars(one?[29,9,3,0,0]:[42,0]):forks(one?[0,1,6,59]:[0,0,1,99]));
  });
  const candidates=result(item,sample('c/d'));
  const a=await h.service.query(candidates,{keyword:'x'});
  assert.equal(a.direct,true);
  assert.equal(a.items[0].fullName,'a/b');
  assert.equal(a.items[0].delta,2);
  assert.equal(a.items[0].change.forks,1);
  assert.equal(a.items[0].growth.weekly.stars,3);
  assert.equal(a.items[0].growth.monthly.stars,4);
  assert.equal(a.items[0].growth.weekly.forks,3);
  const b=await h.build().query(candidates,{metric:'forks'});
  assert.equal(b.items[0].fullName,'c/d');
  assert.equal(b.items[0].delta,2);
  assert.equal(h.calls.length,4);
  assert(h.calls.every(c=>c.url.startsWith('https://api.github.com/repos/') && !c.opts.headers.Authorization));
  assert(h.calls.some(c=>c.opts.headers.Accept.includes('star+json')));
  const changed=GP.project(a,GP.plan({}).spec,now,{date:GP.day(now),rows:{'a/b':[99,99,0,0,now+5]}});
  assert.equal(changed.items[0].delta,2);
  assert.equal((await h.service.query(base,{period:'all'})).source,'search');
});
test('traverse older star pages and newest fork pages through the natural boundary',async()=>{
  const h=harness(url=>{
    const page=new URL(url).searchParams.get('page');
    if (url.includes('stargazers')) return Response.json(stars(page==='2'?[0,0]:[40,2,0]));
    return page==='1'?Response.json(forks([0,0]),{headers:{link:'<next>; rel="next"'}}):Response.json(forks([0,1]));
  });
  const {items}=await h.service.query(result(sample('a/b',102)),{});
  assert.deepEqual(items[0].change,{stars:3,forks:3});
  assert.equal(h.calls.length,4);
  assert.equal(items[0].growth.monthly.forks,4);
  await h.service.clear();
  await h.service.query(base,{},true);
  assert.equal(h.calls.length,7);
});
test('a moved last page is handled without following remote links',async()=>{
  const h=harness(url=>{
    if (url.includes('/forks')) return Response.json([]);
    if (url.endsWith('page=2')) return Response.json(stars([2,0]));
    return Response.json(stars([30]),{headers:{link:'<https://untrusted.invalid/?page=2>; rel="next", <https://untrusted.invalid/?page=2>; rel="last"'}});
  });
  const r=await h.service.query(base,{});
  assert.equal(r.items[0].delta,1);
  assert.equal(r.items[0].change.forks,0);
  assert(h.calls.every(c=>c.url.startsWith('https://api.github.com/')));
});
test('partial or invalid pages never become false zeroes or misleading exact counts',async()=>{
  const h=harness(url=>url.includes('/forks')?
    Response.json(forks([0]),{headers:{link:'<next>; rel="next"'}}):Response.json(stars([0,2])));
  const r=await h.service.query(base,{});
  assert.equal(r.warning,'incomplete');
  assert.equal(r.items[0].delta,null);
  assert.equal(r.items[0].change.forks,null);
  assert.equal(h.calls.length,7);
  const malformed=harness(()=>Response.json([{}]));
  assert.equal((await malformed.service.query(base,{})).basis,'waiting');
});
test('batch GraphQL reads both metrics, uses cursors and never persists token or individual timestamps',async()=>{
  const h=harness((url,o,n)=>{
    assert.equal(url,'https://api.github.com/graphql');
    assert.equal(o.method,'POST');
    const {query}=JSON.parse(o.body);
    if (n===1) {
      assert.match(query,/STARRED_AT/);
      assert.match(query,/CREATED_AT/);
      return Response.json({data:{
        r0:{records:{edges:[{starredAt:at(0)}],pageInfo:{hasNextPage:true,endCursor:'c1'}}},
        r1:{records:{nodes:[{createdAt:at(0)},{createdAt:at(1)}],pageInfo:{hasNextPage:false}}}
      }});
    }
    assert.match(query,/after:"c1"/);
    return Response.json({data:{r0:{records:{edges:[{starredAt:at(0)},{starredAt:at(12)}],pageInfo:{hasNextPage:false}}}}});
  },'local-test');
  const [a,b]=await Promise.all([h.service.query(base,{}),h.service.query(base,{})]);
  assert.deepEqual(a.items[0].change,{stars:2,forks:1});
  assert.deepEqual(b.items[0].change,a.items[0].change);
  assert.equal(h.calls.length,2);
  assert(!JSON.stringify(h.data['gitpulse.additions.v1']).includes('local-test'));
  assert(!JSON.stringify(h.data).includes(at(12)));
});
test('API errors, rate limits, budget and partial GraphQL replies are explicit',async()=>{
  const data={r1:{records:{nodes:[],pageInfo:{hasNextPage:false}}}};
  const partial=harness(()=>Response.json({data,errors:[{path:['r0']}]}),'fake');
  const r=await partial.service.query(base,{});
  assert.equal(r.warning,'incomplete');
  assert.equal(r.items[0].change.forks,0);
  assert.equal(r.items[0].change.stars,null);
  const rate=harness(()=>new Response('',{status:429,headers:{'retry-after':'30'}}));
  assert.equal((await rate.service.query(base,{})).warning,'rate');
  const after=rate.calls.length;
  assert.equal((await rate.build().query(base,{})).until,now+30000);
  assert.equal(rate.calls.length,after);
  const broken=harness(()=>{throw new TypeError();});
  assert.equal((await broken.service.query(base,{})).warning,'network');
  const invalid=harness(()=>new Response('',{status:401}),'fake');
  assert.equal((await invalid.service.query(base,{})).warning,'auth');
  const capped=harness(()=>Response.json([]));
  capped.data['gitpulse.additions.limit.v1']={public:{hits:Array(44).fill(now)}};
  assert.equal((await capped.service.query(base,{})).warning,'rate');
  assert.equal(capped.calls.length,0);
});
test('force, cache reset, worker restart, elapsed days and cancelled work',async()=>{
  const h=harness(()=>Response.json([]));
  await h.service.query(base,{});
  await h.service.query(base,{},true);
  assert.equal(h.calls.length,4);
  h.tick(86400000);
  await h.build().query(base,{});
  assert.equal(h.calls.length,6);
  await h.service.clear();
  assert(!h.data['gitpulse.additions.v1']);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const slow=harness(async()=>{await gate;return Response.json([]);});
  const waiting=slow.service.query(base,{});
  await new Promise(resolve=>setImmediate(resolve));
  await slow.service.clear();
  release();
  await assert.rejects(waiting,{code:'changed'});
});

test('scope uses API candidate order independent of prior net growth, with limits per credential mode',()=>{
  const specs=GP.plan({metric:'forks'}).spec;
  const rows=Array.from({length:22},(_,i)=>({...sample('a/r'+i),candidate:21-i,delta:500-i}));
  const limited=GP.candidates(rows,specs,{rankingSize:5,pageSize:20});
  assert.deepEqual(limited.map(r=>r.candidate),[0,1,2,3,4]);
  assert.equal(GP.candidates(rows,specs,{rankingSize:5,pageSize:20,githubToken:'fake'}).length,20);
  assert.equal(rows[0].candidate,21);
});
test('a failed forced read does not relabel the previous cached addition as new',async()=>{
  const h=harness((url,opts,n)=>n<=2?Response.json(url.includes('/stargazers')?stars([30]):[]):new Response('',{status:403}));
  assert.equal((await h.service.query(base,{})).items[0].delta,0);
  h.tick(100);
  const failed=await h.service.query(base,{},true);
  assert.equal(failed.warning,'denied');
  assert.equal(failed.items[0].delta,null);
});
test('a timed-out direct request stops without returning a false count',async()=>{
  const h=harness((url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason))));
  const r=await h.service.query(base,{});
  assert.equal(r.warning,'timeout');
  assert.equal(r.items[0].delta,null);
});

test('a restricted stargazer list cannot turn missing additions into a measured zero',async()=>{
  for (const response of [Response.json([]),new Response('',{status:403})]) {
    const h=harness(url=>url.includes('stargazers')?response:Response.json(forks([0])));
    const row=(await h.service.query(base,{})).items[0];
    assert.equal(row.change.stars,null);
    assert.equal(row.change.forks,1);
  }
  const empty=harness(()=>Response.json([]));
  assert.equal((await empty.service.query(result(sample('n/empty',0)),{})).items[0].change.stars,0);
  const graph=harness(()=>Response.json({data:{
    r0:{records:{edges:[],pageInfo:{hasNextPage:false}}},
    r1:{records:{nodes:[{createdAt:at(0)}],pageInfo:{hasNextPage:false}}}
  }}),'test');
  assert.equal((await graph.service.query(base,{})).items[0].change.stars,null);
});

test('an anonymous Star login requirement does not stop forks or repeat on another board',async()=>{
  const h=harness(url=>url.includes('/stargazers')?new Response('',{status:401}):Response.json(forks([0,0,34])));
  const [a,b]=await Promise.all([h.service.query(result(item,sample('a/c')),{}),h.service.query(result(sample('a/d')),{})]);
  for (const row of [...a.items,...b.items]) assert.deepEqual(row.change,{stars:null,forks:2});
  assert.equal(a.warning,'incomplete');
  await h.build().query(result(sample('a/e')),{period:'weekly'});
  assert.equal(h.calls.filter(r=>r.url.includes('stargazers')).length,1);
  assert.equal(h.calls.filter(r=>r.url.includes('forks')).length,4);
  h.tick(3600001);
  await h.build().query(base,{});
  assert.equal(h.calls.filter(r=>r.url.includes('stargazers')).length,2);
});

test('monthly newest-first forks count only a confirmed boundary or the last page',async()=>{
  for (const expected of [100,101,400,752,800,1420,1700,1950]) {
    const h=harness(url=>{
      if (url.includes('stargazers')) return Response.json(stars([30]));
      const page=Number(new URL(url).searchParams.get('page'));
      const days=Array.from({length:page===20?50:100},(_,i)=>(page-1)*100+i<expected?2:29);
      return Response.json(forks(days),{headers:{link:page<20?'<next>; rel="next", <?page=20>; rel="last"':''}});
    });
    const record=(await h.service.query(base,{period:'monthly'})).items[0];
    assert.equal(record.change.forks,expected);
    assert.equal(record.growth.daily.forks,0);
    assert(h.calls.length<=7);
  }
});
test('out-of-order or changing fork pages stay unverified, including concurrent period changes',async()=>{
  const h=harness(async url=>{
    await new Promise(done=>setTimeout(done,5));
    if (url.includes('/stargazers')) return Response.json(stars([30]));
    const page=Number(new URL(url).searchParams.get('page'));
    return Response.json(forks(Array(100).fill(page===1?2:1)),{headers:{link:'<next>; rel="next", <?page=20>; rel="last"'}});
  });
  const [month,day]=await Promise.all([h.service.query(base,{period:'monthly'}),h.service.query(base,{period:'daily'})]);
  assert.equal(day.items[0].change.forks,0);
  assert.equal(month.items[0].change.forks,null);
  assert.equal(h.calls.filter(c=>c.url.includes('forks') && c.url.endsWith('page=1')).length,1);
});
test('a single slow repository does not cancel independent jobs and public concurrency is bounded',async()=>{
  let running=0,max=0;
  const h=harness(async(url,{signal})=>{
    running++;
    max=Math.max(max,running);
    try {
      if (url.includes('/a/b/forks')) return await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
      await new Promise(done=>setTimeout(done,2));
      return Response.json(url.includes('stargazers')?stars([31]):forks([0]));
    } finally {running--;}
  });
  const groups=[result(item,sample('a/2'),sample('a/3')),result(sample('a/4'),sample('a/5'),sample('a/6'))];
  const both=await Promise.all(groups.map(g=>h.service.query(g,{})));
  assert.equal(max,1);
  assert.equal(both.flatMap(v=>v.items).filter(i=>i.change.forks===1).length,5);
});

test('timeout cooldown survives a restart, then retries without fabricating counts',async()=>{
  let slow=true;
  const h=harness((url,{signal})=>slow?
    new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason))):
    Response.json(url.includes('stargazers')?stars([0,0]):forks([0])));
  assert.equal((await h.service.query(base,{})).warning,'timeout');
  const calls=h.calls.length;
  slow=false;
  const again=await h.build().query(base,{});
  assert.equal(again.warning,'timeout');
  assert.equal(again.items[0].delta,null);
  assert.equal(h.calls.length,calls);
  h.tick(60001);
  assert.deepEqual((await h.build().query(base,{})).items[0].change,{stars:2,forks:1});
});

test('verification cache keeps recent rows, including an older repository just refreshed',async()=>{
  const h=harness(()=>Response.json([]));
  const rows=Object.fromEntries([['a/b',{}],...Array.from({length:305},(_,i)=>['org/test'+i,{stars:{ts:now-10000+i}}])]);
  const key='gitpulse.additions.v1';
  h.data[key]={date:GP.day(now),rows};
  await h.service.query(base,{period:'daily'},true);
  const saved=h.data[key].rows;
  assert.equal(Object.keys(saved).length,300);
  assert(saved['a/b'] && saved['org/test304']);
  assert(!saved['org/test0']);
  assert(h.calls.every(c=>c.opts.cache==='no-store'));
});
