import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import '../extension/core.js';
import '../extension/event-search.js';
import '../extension/rankings.js';

const now=Date.parse('2026-12-24T08:00:00Z');
const rows=[
 [1,'global/first','unrelated','Go',[],100000,5000,1798099200,900,4,1500,8,3000,9],
 [2,'small/engine','AI reasoning','Python',['rag'],2,0,1798099200,100,9,600,70,2000,170],
 [3,'agent/helper','orchestration','Python',['tools'],null,null,0,150,5,700,80,2100,180]
];
function fixture(input=rows){
 const raw=Buffer.from(JSON.stringify(input)),bytes=gzipSync(raw),hash=createHash('sha256').update(bytes).digest('hex');
 const search={schema:1,status:'ready',revision:hash,repositories:input.length,metadataRepositories:2,metadataPending:1,
  decodedBytes:raw.length,parts:[{file:'catalog-'+hash+'.json.gz',bytes:bytes.length,decodedBytes:raw.length,rows:input.length}]};
 const body={schema:1,coverage:'observed-public-events',globalComplete:false,timeZone:'Asia/Shanghai',
  startedAt:'2026-12-23T17:09:48Z',generatedAt:new Date(now).toISOString(),collectedThrough:'2026-12-24T07:00:00Z',
  ingestedHours:10,search,repositories:{1:[100000,5000,'unrelated','Go',[],1798099200]},
  periods:Object.fromEntries(['daily','weekly','monthly'].map((p,i)=>[p,{partial:true,
   start:i===0?'2026-12-23T16:00:00Z':i===1?'2026-12-20T16:00:00Z':'2026-11-30T16:00:00Z',
   stars:[[1,'global/first',900,4]],forks:[[1,'global/first',900,4]]}]))};
 return {body,bytes};
}
test('keyword ranking scans below the global cutoff, matches descriptions and topics, then ranks true events',async()=>{
 const f=fixture(),data={};let calls=0,writes=0;
 const service=GitRankings.create({clock:()=>now,storage:{get:async()=>data,set:async v=>{writes++;Object.assign(data,v);},remove:async()=>{}},
  request:async url=>{calls++;return url.endsWith('.gz')?new Response(f.bytes):Response.json(f.body);}});
 const input={period:'daily',metric:'stars',terms:['AI','agent','topic:rag'],limit:10};
 const r=await service.query(input);
 assert.deepEqual(r.items.map(r=>r.fullName),['agent/helper','small/engine']);
 assert.equal(r.items[1].delta,100);assert.equal(r.items[1].stars,2);assert.equal(r.items[1].forks,0);
 assert.equal(r.items[0].stars,null);assert.equal(r.items[1].origins.stars,'event-partial');
 assert.equal(r.eventMeta.metadataPending,1);
 const selected=await service.query({...input,selected:'AI',period:'monthly',metric:'forks'});
 assert.equal(selected.items[0].delta,170);assert.equal(selected.items.length,1);
 assert.equal(calls,2);assert.equal(Object.keys(data).length,1);
 assert.equal(writes,2);
 const global=await service.query({period:'daily',metric:'stars'});
 assert.equal(global.items[0].stars,100000);assert.equal(global.items[0].description,'unrelated');
 assert.equal(global.items[0].delta,900);assert.equal(calls,2);
});
test('text matching is deterministic and supports explicit topic, language and repository qualifiers',()=>{
 assert(GitEventSearch.matches(rows[1],'AI'));
 assert(GitEventSearch.matches(rows[1],'topic:rag language:Python'));
 assert(!GitEventSearch.matches(rows[1],'topic:ra'));
 assert(GitEventSearch.matches(rows[1],'repo:small/engine'));
 assert(!GitEventSearch.matches(rows[1],'language:Go'));
});
test('missing, oversized, malformed and incomplete catalog parts fail without Search fallback',async()=>{
 const f=fixture();
 for(const mutate of [b=>delete b.search,b=>b.search.status='budget',b=>b.search.repositories++,
   b=>b.search.parts[0].file='../private.json.gz',b=>b.search.parts[0].decodedBytes++,
   b=>b.search.parts[0].decodedBytes=2097153,b=>b.search.parts[0].bytes++,b=>b.search.parts[0].rows++]){
  const body=structuredClone(f.body);mutate(body);const urls=[];
  const service=GitEventSearch.create({request:async u=>{urls.push(u);return new Response(f.bytes);}});
  await assert.rejects(service.query(body,{terms:['AI'],limit:10}));
  assert(urls.every(u=>u.startsWith('https://raw.githubusercontent.com/librajz/gitpulse-extension/rankings/catalog-')));
 }
 const service=GitEventSearch.create({request:async()=>new Response('',{status:404})});
 await assert.rejects(service.query(f.body,{terms:['AI']}));
 await assert.rejects(service.query(f.body,{terms:[],selected:'other'}));
});
test('duplicate IDs, corrupt gzip, invalid counters and timeouts do not produce a partial ranked sample',async()=>{
 for(const bad of [[rows[0],rows[0]],[{...rows[0]}],[[...rows[0].slice(0,8),-1,...rows[0].slice(9)]]]){
  const f=fixture(bad),service=GitEventSearch.create({request:async()=>new Response(f.bytes)});
  await assert.rejects(service.query(f.body,{terms:['AI']}));
 }
 const f=fixture();
 await assert.rejects(GitEventSearch.create({request:async()=>new Response(new Uint8Array(f.bytes.length))}).query(f.body,{terms:['AI']}));
 const service=GitEventSearch.create({timeout:5,request:(u,{signal})=>new Promise((resolve,reject)=>
  signal.addEventListener('abort',()=>reject(Error('timeout'))))});
 await assert.rejects(service.query(f.body,{terms:['AI']}));
});
test('concurrent period and metric queries coalesce the same catalog scan',async()=>{
 const f=fixture();let calls=0;
 const service=GitEventSearch.create({request:async()=>{calls++;return new Response(f.bytes);}});
 const input={terms:['AI','agent'],limit:10};
 const [a,b]=await Promise.all([service.query(f.body,input),service.query(f.body,{...input,period:'monthly',metric:'forks'})]);
 assert.equal(calls,1);assert.equal(a,b);
 assert.equal(await service.query(f.body,input,a),a);
 await assert.rejects(service.query(f.body,{terms:['AI'],selected:'missing'}));
});
test('a replaced catalog reloads its manifest once and never ranks a downloaded subset',async()=>{
 const first=fixture(),next=fixture(rows.map(r=>[r[0],r[1],r[2]+' updated',...r.slice(3)]));
 let calls=0,manifests=0;const data={};
 const service=GitRankings.create({clock:()=>now,storage:{get:async()=>data,set:async v=>Object.assign(data,v),remove:async()=>{}},
  request:async url=>{
   calls++;
   if(url.endsWith('snapshot.json'))return Response.json(++manifests===1?first.body:next.body);
   return url.includes(first.body.search.revision)?new Response('',{status:404}):new Response(next.bytes);
  }});
 const r=await service.query({period:'daily',metric:'stars',terms:['AI'],limit:10});
 assert.equal(r.items[0].fullName,'small/engine');
 assert.equal(manifests,2);assert.equal(calls,4);assert.equal(Object.keys(data).length,1);
});
test('a failed manifest refresh retains previously computed keyword rankings without downloading shards',async()=>{
 const f=fixture(),data={};let time=now,fail=false,calls=0;
 const service=GitRankings.create({clock:()=>time,storage:{get:async()=>data,set:async v=>Object.assign(data,v),remove:async()=>{}},
  request:async url=>{calls++;if(fail)throw {code:'network'};return url.endsWith('.gz')?new Response(f.bytes):Response.json(f.body);}});
 const input={period:'daily',metric:'stars',terms:['AI'],limit:10};
 const first=await service.query(input);time+=60001;fail=true;
 const cached=await service.query(input,true);
 assert.equal(cached.items[0].delta,first.items[0].delta);assert(cached.stale);
 assert.equal(cached.warning,'network');assert.equal(calls,3);
});
