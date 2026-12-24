import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/runtime.js';
import '../extension/config.js';
import '../extension/core.js';
import '../extension/transport.js';
import '../extension/data.js';

const {keys} = GP;
const ms = new Date('2026-12-20T12:00:00').getTime();
const html = "<article class='Box-row'><h2><a href='/abc/test'>abc / test</a></h2><p>dog &amp; 猫</p>" +
  "<span itemprop='programmingLanguage'>Go</span><a href='/abc/test/stargazers'>1,245</a>" +
  "<a href='/abc/test/forks'>9</a><span>1,100 stars today</span></article>";
const repo = {full_name:'abc/test',description:'ok',stargazers_count:80,forks_count:2};
const api = (items=[repo]) => Response.json({items,total_count:items.length});
const word = {keyword:'AI'};
function harness(fn=()=>api(), seed={}) {
  const data = structuredClone(seed);
  const calls = [];
  let time = ms;
  const storage = {
    get:async key => structuredClone(key===null ? data : Object.fromEntries([key].flat().map(k => [k,data[k]]))),
    set:async values => Object.assign(data,structuredClone(values)),
    remove:async key => [key].flat().forEach(k => delete data[k])
  };
  const build = () => GitData.create({storage,clock:()=>time,timeout:30,
    request:async (url,o) => { calls.push({url,o});return fn(url,o,calls.length); }});
  return {storage,data,calls,build,service:build(),tick:n => time+=n};
}
test('v2 navigation, empty words and custom folders survive', () => {
  const s = GP.state({[keys.watch]:[],[keys.favorites]:[{fullName:'a/b',category:'Project'}],
    [keys.view]:{nav:'watch',watchTab:'favorites',favoriteCategory:'Project'}});
  assert.equal(s.view.nav,'favorites');
  assert.deepEqual(s.words,[]);
  assert(s.folders.includes('Project'));
  assert.equal(s.view.favoriteCategory,'Project');
  assert.equal(GP.state({[keys.view]:{nav:'watch'}}).view.nav,'overview');
  assert.equal(GP.state({[keys.view]:{nav:'keywords'}}).view.nav,'overview');
  assert.equal(GP.state({[keys.settings]:{rankingSize:15}}).settings.watchCount,15);
  assert.deepEqual(GP.state({[keys.watch]:[' AI ','ai','  ','tools']}).words,['ai','tools']);
  assert.equal(GP.state({[keys.watch]:Array.from({length:15},(_,i)=>i)}).words.length,12);
  assert.equal(GP.state({[keys.settings]:{theme:'no',defaultMetric:'fake',githubToken:' key '}}).settings.githubToken,'key');
});
test('four built-in apps, no default folders and validated custom category IDs',()=>{
  assert.deepEqual(GP.categories,['all','android','ios','web','linux']);
  assert.deepEqual(GP.state({}).folders,[]);
  const rule={id:'rule-demo',name:'AI',query:'topic:llm'};
  const rules=GP.appRules([null,{},rule,rule,{...rule,id:'bad id'}, {...rule,id:'rule-other',name:'work',query:'is:private'}]);
  assert.deepEqual(rules,[rule]);
  assert.deepEqual(GP.categoryIds(rules).slice(-1),['rule-demo']);
  const old=GP.state({[keys.settings]:{rules,defaultCategory:rule.id},[keys.view]:{listCategory:rule.id}});
  assert.equal(old.view.appsCategory,'android');
  assert.equal(GP.state({[keys.settings]:{rules},[keys.view]:{appsCategory:rule.id}}).view.appsCategory,rule.id);
  assert.equal(old.view.listCategory,rule.id);
  assert.equal(GP.state({[keys.view]:old.view}).view.appsCategory,'android');
});
test('keyword pool deduplicates, keeps new sample values, interleaves ranks and excludes older days',()=>{
  const now=Date.UTC(2026,11,21,12);
  assert.equal(GP.mergeWatch([]),null);
  const a={ts:now,items:[{fullName:'one/A',stars:10,candidate:0},{fullName:'two/b',stars:6,candidate:1}]};
  const b={ts:now+1,items:[{fullName:'three/c',stars:5,candidate:0},{fullName:'one/a',stars:17,candidate:1}]};
  const pool=GP.mergeWatch([a,b,{ts:now-86400000,items:[{fullName:'old/d'}]}]);
  assert.deepEqual(pool.items.map(r=>r.fullName),['one/a','three/c','two/b']);
  assert.equal(pool.items[0].stars,17);
  assert.equal(b.items[1].candidate,1);
  assert.equal(pool.warning,'partial');
  assert.equal(GP.mergeWatch([{...a,stale:true,warning:'rate',until:now+1}]).until,now+1);
});
test('page sizes accept integers within the sample and API limits, removed settings are ignored',()=>{
  const settings={pageSize:'73',overviewSize:'7',showDescriptions:false,showTotals:false,defaultLanguage:'Java',defaultCategory:'web'};
  const s=GP.state({[keys.settings]:settings,[keys.view]:{watchKeyword:'AI'}});
  assert.equal(s.settings.pageSize,73);
  assert.equal(s.settings.overviewSize,7);
  assert.equal(s.view.watchKeyword,'');
  assert.equal(s.view.watchLanguage,'all');
  assert.equal(s.view.appsCategory,'android');
  for (const value of ['0','-5','3.4','101']) {
    const {settings}=GP.state({[keys.settings]:{pageSize:value,overviewSize:value}});
    assert.equal(settings.pageSize,30);
    assert.equal(settings.overviewSize,20);
  }
});
test('safe, stable queries, explicit qualifiers and filters', () => {
  assert.equal(GP.plan({}).key,GP.plan({category:'all',metric:'stars'}).key);
  assert.equal(GP.plan({page:12345,pageSize:50}).spec.page,20);
  const {spec} = GP.plan({keyword:'language:Go topic:llm',language:'C#',period:'weekly'});
    const q = new URL(GP.searchURL(spec)).searchParams.get('q');
  assert.match(q,/language:Go topic:llm/);
  assert(!q.includes('C#'));
  assert(!q.includes('pushed:>='));
  assert(GP.trendingURL({language:'C#',period:'daily'}).includes('/csharp?'));
  assert(GP.searchURL(GP.plan({category:'web'}).spec).includes('self-hosted'));
  assert.equal(GP.categoryOf({fullName:'a/b',topics:['llm']}),'ai');
  assert(GP.matches({fullName:'A/b'},' a/'));
  assert(!GP.validName('a/..'));
  assert(!GP.validName('https://evil.test/r'));
  assert(!GP.validName(null));
});
test('keyword OR groups preserve scopes, respect five operators, and keep stable cache keys',()=>{
  const words=['AI','agent','rag','llm'];
  const queries=GP.watchQueries(words,{pageSize:10});
  assert.equal(queries.length,1);
  assert.equal(queries[0].spec.keyword,'agent OR AI OR llm OR rag');
  assert.equal(queries[0].trending,false);
  const q=new URL(GP.searchURL(queries[0].spec)).searchParams.get('q');
  assert.equal(q,'agent OR AI OR llm OR rag in:name,description,topics archived:false is:public');
  assert(!q.includes('('));
  assert.equal(queries[0].key,GP.watchQueries(words.reverse(),{pageSize:10})[0].key);
  const twelve=GP.watchQueries(Array.from({length:12},(_,i)=>'term'+i),{});
  assert.equal(twelve.length,2);
  assert(twelve.every(q=>q.terms.length===6));
  const groups=GP.watchQueries(['AI','ai','模型','topic:llm','topic:rag','deep learning','OR','-foo','"AI"'],{});
  assert.deepEqual(groups.map(g=>g.terms.length),[2,1,1,1,1,1,1]);
  assert(groups.some(g=>g.spec.keyword==='deep learning'));
  assert.equal(GP.watchQueries([],{}).length,0);
  const long=GP.watchQueries(['a'.repeat(80),'b'.repeat(80),'c'.repeat(80),'d'.repeat(80)],{});
  assert.equal(long.length,2);
  assert(long.every(g=>g.spec.keyword===g.terms.join(' OR ') && g.spec.keyword.length<=256));
  assert.equal(long[0].spec.keyword.length,248);
  assert.equal(GP.watchQueries(['deep-learning','AutoGPT','C++'],{}).length,2);
});
test('trending parser handles alternate quotes, dedupes, parses entities and falls back on markup change', () => {
  const rows = GitData.trendingRows(html+html.replaceAll("'",'"'));
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0],{fullName:'abc/test',stars:1245,forks:9,language:'Go',topics:[],delta:1100,description:'dog & 猫'});
  assert.throws(()=>GitData.trendingRows('<!doctype html>'),{code:'format'});
  assert.throws(()=>GitData.searchRows({}),{code:'format'});
  assert.equal(GitData.searchRows({items:[repo,{...repo,private:true},null]}).length,1);
});
const multi={keyword:'agent OR AI OR llm OR rag',metric:'stars',pageSize:2};
test('increment queries never inject cumulative floors and still preserve explicit user qualifiers',async()=>{
  const seen=[];
  const h=harness(url=>{
    const q=new URL(url).searchParams.get('q');
    seen.push(q);
    assert(!/\b(?:stars|forks):/.test(q));
    return Response.json({items:[repo],total_count:1,incomplete_results:false});
  });
  for (const period of ['daily','weekly','monthly','all']) await h.service.query({...multi,period});
  assert.equal(h.calls.length,1);
  assert.match(seen[0],/agent OR AI OR llm OR rag/);
  assert(!new URL(GP.searchURL(GP.plan({period:'all'}).spec)).searchParams.get('q').includes('stars:'));
  assert(new URL(GP.searchURL(GP.plan({keyword:'topic:llm stars:>5'}).spec)).searchParams.get('q').includes('stars:>5'));
});
test('a small cumulative repository outranks a popular one when its measured daily weekly or monthly increase is larger',async()=>{
  const high={full_name:'big/popular',stargazers_count:500000,forks_count:50000};
  const low={full_name:'new/fast',stargazers_count:500,forks_count:50};
  const hist={};
  for (const period of ['daily','weekly','monthly']) hist[GP.day(GP.shift(GP.periodStart(period,ms),-1))]={
    'big/popular':[499990,49995,499990,49995,ms-86400000],
    'new/fast':[100,10,100,10,ms-86400000]};
  const h=harness(()=>Response.json({items:[high,low],total_count:2,incomplete_results:false}),{[keys.history]:hist});
  for (const period of ['daily','weekly','monthly']) for (const metric of ['stars','forks']) {
    const r=await h.service.query({...multi,period,metric});
    assert.equal(r.items[0].fullName,'new/fast');
    assert.equal(r.items[0].delta,metric==='stars'?400:40);
  }
  assert.equal(h.calls.length,2);
});
test('4.7 cumulative-filtered cache is rejected both when fresh and on an offline fallback',async()=>{
  const filtered={ts:ms,source:'search',items:[{fullName:'old/big',stars:900000,forks:99}],
    candidateFloor:100000,searchComplete:true};
  const seed={[GP.plan(multi).key]:filtered,[keys.watch]:['AI']};
  assert.equal(GP.usable(filtered,ms),false);
  assert.equal(GP.fresh(filtered,GP.defaults,ms),false);
  const h=harness(()=>api(),seed);
  const result=await h.service.query(multi);
  assert.equal(h.calls.length,1);
  assert.equal(result.items[0].fullName,'abc/test');
  assert.equal(result.candidateFloor,undefined);
  assert.deepEqual(h.data[keys.watch],['AI']);
  const offline=harness(()=>{throw new TypeError('offline');},seed);
  await assert.rejects(offline.service.query(multi),{code:'network'});
  assert.equal(offline.calls.length,1);
});
test('incomplete source results remain partial and are reused without additional narrowing attempts',async()=>{
  const h=harness(()=>Response.json({items:[repo],total_count:1000,incomplete_results:true}));
  const result=await h.service.query(multi);
  assert.equal(result.warning,'partial');
  assert.equal(result.searchComplete,undefined);
  await h.service.query({...multi,period:'weekly'});
  assert.equal(h.calls.length,1);
});
test('default overview fires two requests even for ten simultaneous tabs, token stays on API',async () => {
  const h = harness(url=>url.includes('trending') ? new Response(html) : api(),
    {[keys.settings]:{githubToken:'demo'}});
  await Promise.all(Array.from({length:10},()=>Promise.all([{},word,{}].map(s=>h.service.query(s)))));
  assert.equal(h.calls.length,2);
  assert(!h.calls.find(c=>c.url.includes('trending')).o.headers.Authorization);
  assert.equal(h.calls.find(c=>c.url.includes('api.github')).o.headers.Authorization,'Bearer demo');
  assert(!JSON.stringify(h.data[GP.plan(word).key]).includes('demo'));
  await h.build().query(word);
  assert.equal(h.calls.length,2);
  h.tick(600001);
  await h.service.query(word);
  assert.equal(h.calls.length,3);
});
test('trending failure uses Search, unavailable network uses saved data',async () => {
  const h = harness((url,o,n) => {
    if (n>2) throw new TypeError();
    return n===1 ? new Response('invalid') : api();
  });
  assert.equal((await h.service.query({})).basis,'waiting');
  const result = await h.service.query({},true);
  assert.equal(result.stale,true);
  assert.equal(result.warning,'network');
  assert.equal(result.items.length,1);
  assert.equal(h.calls.length,4);
});
test('pagination never wraps back to Trending or repeats the last complete page', async () => {
  assert.equal(GP.plan({page:2}).trending,false);
  const h=harness(()=>Response.json({items:Array(30).fill(repo),total_count:10000}));
  assert.equal((await h.service.query({page:32})).more,true);
  assert.equal((await h.service.query({page:33})).more,false);
  assert(h.calls.every(c=>c.url.startsWith('https://api.github.com/search/')));
});
test('rate limits persist across worker wakeups and self-release', async () => {
  const h=harness((url,o,n)=>n===1 ? new Response('',{status:429,headers:{'Retry-After':'7'}}) : api());
  await assert.rejects(h.service.query(word),{code:'rate',until:ms+7000});
  await assert.rejects(h.build().query({keyword:'x'}),{code:'rate'});
  assert.equal(h.calls.length,1);
  h.tick(7100);
  await h.service.query(word);
  assert.equal(h.calls.length,2);
  assert.equal(GitData.retryTime(new Headers({'x-ratelimit-remaining':'0','x-ratelimit-reset':String(ms/1000+5)}),ms),ms+5000);
});
test('burst does not block behind a minute-long sleep', async () => {
  const h=harness();
  const results = await Promise.allSettled(Array.from({length:12},(_,i)=>h.service.query({keyword:String(i)})));
  assert.equal(results.filter(r=>r.reason?.code==='rate').length,4);
  assert.equal(h.calls.length,8);
});
test('secondary 403 with positive quota is a persistent rate limit, never an auth error',async()=>{
  const h=harness(()=>Response.json({message:'You have exceeded a secondary rate limit. Please wait a few minutes.'},
    {status:403,headers:{'x-ratelimit-remaining':'1'}}));
  await assert.rejects(h.service.query(word),{code:'rate',until:ms+60000});
  await assert.rejects(h.build().query({keyword:'next'}),{code:'rate'});
  assert.equal(h.calls.length,1);
});
test('server search quota reserves capacity and cannot increase from late same-window replies',async()=>{
  const h=harness(()=>Response.json({items:[repo],total_count:1},{headers:{
    'x-ratelimit-remaining':'1','x-ratelimit-reset':String(ms/1000+50)}}));
  await h.service.query(word);
  const result=await Promise.allSettled([h.service.query({keyword:'b'}),h.service.query({keyword:'c'})]);
  assert.equal(result.filter(r=>r.status==='rejected'&&r.reason.code==='rate').length,1);
  assert.equal(h.calls.length,2);
  assert.equal(h.data[keys.budget].searchLeft,0);
  h.tick(60001);
  await h.build().query({keyword:'after'});
  assert.equal(h.calls.length,3);
});
test('errors are specific, timeout spans the body, 5xx retries only once',async () => {
  for (const [status,code] of [[401,'auth'],[403,'denied'],[422,'query'],[400,'http']]) {
    const h=harness(()=>new Response('',{status}));
    await assert.rejects(h.service.query(word),{code});
    assert.equal(h.calls.length,1);
  }
  const slow=harness((url,{signal})=>({ok:true,headers:new Headers(),json:()=>new Promise((resolve,reject)=>
    signal.addEventListener('abort',()=>reject(signal.reason)))}));
  await assert.rejects(slow.service.query(word),{code:'timeout'});
  const h=harness((url,o,n)=> n===1 ? new Response('',{status:502}) : api());
  await h.service.query(word);
  assert.equal(h.calls.length,2);
});
test('v2 snapshots give measured changes, missing history never invents a change', () => {
  const names=['a/b','c/d','e/f'];
  const repos = Object.fromEntries(names.map(name=>[name,[24,12]]));
  const hist=GitData.migrate({scopes:{global:{dates:{'2026-12-13':{last:{repos}}}}}},ms);
  const rows=names.map((fullName,i)=>({fullName,stars:34+i,forks:23-i}));
  const {spec}=GP.plan({period:'weekly'});
  const result=GitData.rank(rows,hist,spec,ms,'search');
  assert.equal(result.basis,'snapshot');
  assert.deepEqual(result.items.map(r=>r.delta),[12,11,10]);
  assert.deepEqual(result.items[0].series,[24,36]);
  assert.equal(GitData.rank(rows,{},spec,ms,'search').items[0].delta,null);
  GitData.record(hist,rows,ms+40*86400000);
  assert(!hist['2026-12-13']);
});
test('at most two recent queries per snapshot, clearing retains preferences and history',async () => {
  const h=harness(()=>api(),{[keys.watch]:['x'],['gitpulse.cache.v2.abc']:{value:1}});
  for (const keyword of ['a','b','c','d']) await h.service.query({keyword});
  assert.equal((await h.service.snapshot(true)).recorded,2);
  assert.equal(h.calls.length,6);
  await h.service.clear(true);
  assert.deepEqual(h.data[keys.watch],['x']);
  assert(h.data[keys.history]);
  assert(!Object.keys(h.data).some(k=>k.startsWith(keys.cache) || k.startsWith('gitpulse.cache')));
});
test('quota errors preserve live rows and are never reported as saved snapshots',async()=>{
  const h=harness();
  h.storage.set=async()=>{throw new Error('quota');};
  const result=await h.service.query(word);
  assert.equal(result.warning,'storage');
  assert.equal(result.items[0].fullName,'abc/test');
  await assert.rejects(h.service.snapshot(true),{code:'storage'});
});
test('a cleared cache cannot be repopulated by a late response',async()=>{
  let finish;
  const h=harness(()=>new Promise(resolve=>{finish=()=>resolve(api());}));
  const request=h.service.query(word);
  await new Promise(resolve=>setImmediate(resolve));
  await h.service.clear();
  finish();
  await assert.rejects(request,{code:'changed'});
  assert(!h.data[GP.plan(word).key]);
});

test('local calendar boundaries, negative deltas, zero and unknown last even for tiny samples',()=>{
  const date=new Date('2026-01-01T08:00:00').getTime();
  assert.equal(GP.day(GP.periodStart('weekly',date)),'2025-12-29');
  assert.equal(GP.day(GP.periodStart('monthly',date)),'2026-01-01');
  assert.equal(GP.day(GP.periodStart('weekly',ms)),'2026-12-14');
  const rows=[{fullName:'a/a',stars:50,forks:20},{fullName:'b/b',stars:4000,forks:100},
    {fullName:'c/c',stars:9999,forks:2000},{fullName:'d/d',stars:3,forks:2}];
  const history={'2025-12-28':{'a/a':[32,12,30,11]},
    '2025-12-31':{'a/a':[38,22,37,20],'b/b':[4009,93,3999,80],'d/d':[3,2,1,1]}};
  const result=GitData.rank(rows,history,GP.plan({}).spec,date,'search');
  assert.deepEqual(result.items.map(r=>r.delta),[12,0,-9,null]);
  assert.equal(result.items[0].change.forks,-2);
  assert.equal(result.items[0].growth.weekly.stars,18);
  assert.equal(result.items[0].growth.monthly.stars,12);
  const forks=GP.project(result,{period:'daily',metric:'forks'},date);
  assert.deepEqual(forks.items.map(r=>r.delta),[7,0,-2,null]);
  assert.equal(GP.project(result,{period:'all',metric:'stars'},date).items[0].fullName,'c/c');
  assert.equal(result.items[0].fullName,'a/a');
});
test('one Search request across periods, restart retains opening and latest counts, no stale delta tomorrow',async()=>{
  let stars=80;
  const h=harness(()=>api([{...repo,stargazers_count:stars,forks_count:stars-70}]));
  const [daily,weekly]=await Promise.all([h.service.query(word),h.service.query({...word,period:'weekly'})]);
  assert.equal(h.calls.length,1);
  assert.equal(daily.items[0].delta,null);
  assert.equal(weekly.items[0].delta,null);
  stars=85;
  const next=await h.build().query(word,true);
  assert.equal(next.items[0].change.partial,true);
  assert.equal(next.items[0].delta,5);
  stars=87;
  await h.build().query(word,true);
  assert.deepEqual(h.data[keys.live].rows['abc/test'].slice(0,4),[87,17,80,10]);
  assert.deepEqual(h.data[keys.totals]['abc/test'].slice(0,2),[87,17]);
  h.tick(12*3600000-1000);
  await h.build().query(word,true);
  h.tick(2000);
  stars=92;
  const newDay=await h.build().query(word);
  assert.equal(newDay.items[0].change.partial,false);
  assert.equal(newDay.items[0].change.forks,5);
  assert.equal(newDay.items[0].delta,5);
  assert.equal(GP.project(next,GP.plan(word).spec,newDay.ts).items[0].delta,null);
  assert.equal(h.data[keys.history]['2026-12-20']['abc/test'][0],87);
});
test('rolling 30 local dates, month opening on day 31, durable totals, no 320 row cap',async()=>{
  let n=0;
  const h=harness(()=>api([{...repo,stargazers_count:100+n}]));
  h.tick(new Date('2026-12-31T08:00:00').getTime()-ms);
  let result;
  for (;n<=31;n++) {
    result=await h.build().query({...word,period:'monthly'},true);
    h.tick(86400000);
  }
  assert.equal(result.items[0].delta,31);
  assert.equal(Object.keys(h.data[keys.history]).length,29);
  assert.equal(h.data[keys.live].date,'2027-01-31');
  assert(!h.data[keys.history]['2027-01-01']);
  h.tick(40*86400000);
  await h.build().maintain();
  assert.deepEqual(h.data[keys.history],{});
  assert.equal(h.data[keys.totals]['abc/test'][0],131);
  assert(!h.data[GP.plan(word).key]);
  const hist=GitData.record({},Array.from({length:401},(_,i)=>({fullName:'a/r'+i,stars:5,forks:2})),ms);
  assert.equal(Object.keys(hist[GP.day(ms)]).length,401);
});
test('Trending exposes measured origin and explicit zero, missing delta is unknown',()=>{
  const zero=GitData.trendingRows(html.replace('1,100 stars','0 stars'));
  const r=GitData.rank(zero,{},GP.plan({}).spec,ms,'trending').items[0];
  assert.equal(r.change.upstream,true);
  assert.equal(r.change.stars,0);
  assert.equal(r.change.forks,null);
  const strict=GP.project({items:[r],ts:ms},{...GP.plan({}).spec,strictGrowth:true},ms);
  assert.equal(strict.items[0].delta,null);
  assert.equal(strict.basis,'waiting');
  assert.equal(r.growth.daily.stars,0);
  const live={date:GP.day(ms),rows:{[r.fullName]:[r.stars+6,r.forks,r.stars,r.forks,ms+10]}};
  const next=GP.project({items:[r],ts:ms},GP.plan({}).spec,ms+10,live);
  assert.equal(next.items[0].change.stars,6);
  assert.equal(next.items[0].origins.stars,'partial');
  assert.equal(GitData.trendingRows(html.replace('stars today',''))[0].delta,null);
});

test('a later capture updates other cached scopes without refetching or adding deltas twice',async()=>{
  let stars=500;
  const h=harness(()=>api([{...repo,stargazers_count:stars}]));
  await h.service.query(word);
  h.tick(1000);
  stars=525;
  await h.service.query({keyword:'new'});
  const cached=await h.build().query(word);
  assert.equal(cached.items[0].stars,525);
  assert.equal(cached.items[0].delta,25);
  const projected=GP.project(cached,GP.plan(word).spec,ms+2000,h.data[keys.live]);
  assert.equal(projected.items[0].delta,25);
  assert.equal(h.calls.length,2);
});

test('offline after midnight suppresses yesterday’s growth, a malformed Trending fork count is never saved as zero',async()=>{
  const h=harness((url,o,n)=>{
    if (n>1) throw new Error('offline');
    return new Response(html);
  });
  assert.equal((await h.service.query({})).items[0].delta,1100);
  h.tick(86400000);
  const cached=await h.service.query({});
  assert(cached.stale);
  assert.equal(cached.items[0].delta,null);
  assert.equal(cached.items[0].stars,1245);
  assert.throws(()=>GitData.trendingRows(html.replace("<a href='/abc/test/forks'>9</a>",'')),{code:'format'});
});

test('long intervals validate and preserve existing preferences',()=>{
  for (const refreshMinutes of [1,5,10,17,90,120,1475,10080]) {
    const s=GP.state({[keys.settings]:{refreshMinutes,snapshotHours:168}}).settings;
    assert.equal(s.refreshMinutes,refreshMinutes);
    assert.equal(s.snapshotMinutes,10080);
    assert.equal(GP.fresh({ts:ms},s,ms+300000),refreshMinutes>5);
  }
  assert.equal(GP.state({[keys.settings]:{refreshMinutes:0,snapshotHours:10000}}).settings.refreshMinutes,10);
  assert.equal(GP.interval('1.5',60),90);
  assert.equal(GP.interval('0.25',1440),360);
  for (const x of ['',0,NaN,-1,0.01,10081,'4min','5e1']) assert.equal(GP.interval(x),null);
  assert.equal(GP.interval('10',2),null);
  assert.equal(GP.state({[keys.settings]:{snapshotHours:0}}).settings.backgroundEnabled,false);
  assert.equal(GP.state({[keys.settings]:{snapshotMinutes:97,backgroundEnabled:false}}).settings.snapshotMinutes,97);
});

test('verified additions win independently, including zero, while all other rows keep snapshot values',()=>{
  const verified=new Map([['daily:a/repo',{ts:ms,stars:0,forks:null}],
    ['daily:b/repo',{ts:ms,stars:null,forks:9}],['daily:c/repo',{ts:ms,stars:7,forks:0}]]);
  const rows=['a','b','c','d'].map((name,i)=>({fullName:name+'/repo',stars:100,forks:40,
    growth:{daily:{stars:10-i,forks:-3,partial:i>0,upstream:i===2},weekly:{stars:22,forks:7}}}));
  const result={items:rows,ts:ms,more:true};
  const spec={period:'daily',metric:'stars'};
  const out=GP.project(result,spec,ms,null,verified);
  assert.equal(out.more,true);
  assert.deepEqual(out.items.map(r=>r.delta),[9,7,7,0]);
  assert.equal(out.items.at(-1).change.forks,-3);
  assert.deepEqual(out.items.at(-1).origins,{stars:'github',forks:'snapshot'});
  assert.deepEqual(out.items[0].origins,{stars:'partial',forks:'github'});
  const strict=GP.project(out,{...spec,strictGrowth:true},ms,null,verified);
  assert.deepEqual(strict.items.map(r=>r.delta),[7,0,null,null]);
  assert.equal(strict.items[0].change.forks,0);
  assert.equal(strict.items.find(r=>r.fullName==='b/repo').change.forks,9);
  const live={date:GP.day(ms),rows:{'a/repo':[110,42,80,30,ms+100]}};
  const updated=GP.project(out,spec,ms+100,live,verified);
  assert.equal(updated.items.at(-1).change.stars,0);
  assert.equal(updated.items.at(-1).change.forks,-1);
  assert.equal(updated.items.at(-1).stars,110);
  assert.equal(GP.project(out,{...spec,period:'all'},ms,null,verified).items[0].change,null);
  assert.equal(GP.project(out,{...spec,period:'weekly'},ms,null,verified).items[0].delta,22);
  assert.equal(GP.project(out,spec,ms+600001,null,verified).items[0].delta,10);
  assert.equal(GP.project(out,spec,GP.shift(ms,1),null,verified).items[0].delta,null);
  assert.equal(rows[0].growth.daily.stars,10);
});

test('a local partial baseline takes priority over a different Trending time window',()=>{
  const repo={fullName:'a/b',stars:80,forks:20,delta:56};
  const history={[GP.day(ms)]:{'a/b':[70,22,70,22,ms-5000]}};
  const r=GitData.rank([repo],history,GP.plan({}).spec,ms,'trending').items[0];
  assert.equal(r.change.stars,10);
  assert.equal(r.change.forks,-2);
  assert.equal(r.origins.stars,'partial');
});

test('overview set prefers Trending, deduplicates ignoring case, then ranks all loaded rows',()=>{
  const row=(fullName,candidate,n)=>({fullName,candidate,stars:100,forks:6,growth:{daily:{stars:n}}});
  const primary={source:'trending',ts:ms,items:[row('Test/A',0,3),row('test/B',1,2)]};
  const extra={source:'search',ts:ms-1,items:[row('test/a',0,999),...Array.from({length:50},(_,i)=>row('other/r'+i,i+1,i))].reverse()};
  const merged=GP.overview(primary,extra);
  assert.equal(merged.items.length,50);
  assert.equal(merged.source,'mixed');
  assert.equal(merged.items[0].fullName,'Test/A');
  assert.equal(merged.items.at(-1).fullName,'other/r47');
  assert.equal(GP.project(merged,GP.plan({}).spec,ms).items[0].fullName,'other/r47');
  assert.equal(GP.overview(primary,{...extra,ts:ms-86400000}).items.length,2);
  assert.equal(GP.overview(primary,{...extra,stale:true}).items.length,2);
  assert.equal(GP.overview(extra).items.length,50);
  assert.equal(extra.items.length,51);
  assert.equal(GP.state({[keys.settings]:{pageSize:30}}).settings.overviewSize,20);
});

test('board sizes accept individual counts, page over one hundred and deduplicate in source order',()=>{
  for(const value of [0,-1,1.3,1001,'','-','1e3',null]) assert.equal(GP.boardCount(value),null);
  for(const value of ['1',17,99,1000]) assert.equal(GP.boardCount(value),+value);
  const s=GP.state({[keys.settings]:{watchCount:'28',topCount:145}}).settings;
  assert.equal(s.watchCount,28);
  assert.equal(s.topCount,145);
  assert.equal(GP.plan({keyword:'X',pageSize:28}).spec.pageSize,28);
  assert.equal(GP.plan({keyword:'X',pageSize:145,page:2}).spec.pageSize,100);
  const page=start=>({ts:ms,source:'search',items:Array.from({length:100},(_,i)=>({candidate:i,fullName:'x/r'+(start+i)}))});
  const merged=GP.overview(page(1),page(100),145);
  assert.equal(merged.items.length,145);
  assert.equal(merged.items.at(-1).fullName,'x/r145');
  assert.equal(merged.source,'search');
});

test('compact response cache bounds groups, age and rows without evicting snapshots or totals',async()=>{
  const h=harness(()=>api(),{[keys.watch]:['test']});
  for (let i=0;i<15;i++) {
    await h.service.query({keyword:'case'+i});
    h.tick(70000);
  }
  const list=()=>Object.keys(h.data).filter(k=>k.startsWith(keys.cache));
  assert.equal(list().length,12);
  const latest=GP.plan({keyword:'case14'}).key;
  assert.equal(h.data[latest].items[0].change,undefined);
  assert.equal(h.data[latest].items[0].origins,undefined);
  assert.equal(h.data[latest].items[0].delta,undefined);
  assert.equal((await h.build().query({keyword:'case14'})).items[0].delta,0);
  assert.equal(h.calls.length,15);
  assert(h.calls.every(c=>c.o.cache==='no-store' && c.o.referrerPolicy==='no-referrer'));
  h.tick(7*86400000);
  await h.build().maintain();
  assert.equal(list().length,0);
  assert.deepEqual(h.data[keys.watch],['test']);
  assert.equal(h.data[keys.totals]['abc/test'][0],80);
  assert.equal(h.data[keys.history][GP.day(ms)]['abc/test'][0],80);
  const big=harness(()=>api(Array.from({length:100},(_,i)=>({...repo,full_name:'demo/repo'+i}))));
  for(let page=1;page<=7;page++) await big.service.query({keyword:'demo',page,pageSize:100});
  assert.equal(big.data[keys.recent].length,6);
  assert.equal(big.data[keys.recent].reduce((n,r)=>n+r.count,0),600);
  assert(!big.data[GP.plan({keyword:'demo',pageSize:100}).key]);
  assert.equal(big.data[keys.live].rows['demo/repo99'][0],80);
});
test('old recent entries cannot remove user data and expired responses are not served offline',async()=>{
  const key=GP.plan(word).key;
  const h=harness(()=>{throw Error('offline');},{
    [keys.recent]:[{key:keys.favorites,ts:0},{key,ts:ms-8*86400000}],
    [keys.favorites]:['saved'],[key]:{ts:ms-8*86400000,items:[]}
  });
  await assert.rejects(h.service.query(word),{code:'network'});
  await h.service.maintain();
  assert.deepEqual(h.data[keys.favorites],['saved']);
  assert(!h.data[key]);
  h.storage.getKeys=async()=>Object.keys(h.data);
  await h.service.clear();
  assert.deepEqual(h.data[keys.favorites],['saved']);
});
