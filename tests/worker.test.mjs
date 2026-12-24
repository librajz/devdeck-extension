import test from 'node:test';
import assert from 'node:assert/strict';
import {createContext,Script} from 'node:vm';
import {readFileSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';

function worker(reply) {
  const data={},listeners={},requests=[],alarms=[],tabs=[];
  const event=name=>({addListener:listener=>{listeners[name]=listener;}});
  const local={
    get:async keys=>structuredClone(keys===null ? data : Object.fromEntries([keys].flat().map(k=>[k,data[k]]))),
    set:async values=>Object.assign(data,structuredClone(values)),
    remove:async keys=>[keys].flat().forEach(k=>delete data[k])
  };
  const chrome={
    runtime:{id:'gp',getManifest:()=>({version:'1.0.0'}),getURL:p=>'chrome-extension://gp/'+p,onInstalled:event('install'),onStartup:event('start'),onMessage:event('message')},
    storage:{local},
    action:{onClicked:event('click')},tabs:{create:o=>tabs.push(o.url)},
    alarms:{get:async name=>alarms.find(a=>a.name===name),clear:async()=>{alarms.length=0;},
      create:(name,o)=>alarms.splice(0,alarms.length,{name,...o}),onAlarm:event('alarm')}
  };
  const execute=file=>new Script(readFileSync('extension/'+file,'utf8'),{filename:resolve('extension',file)}).runInContext(context);
  const context=createContext({chrome,importScripts:(...files)=>files.forEach(execute),setTimeout,clearTimeout,
    URL,URLSearchParams,AbortController,TextDecoder,fetch:async (url,init)=>{
      requests.push({url,headers:init.headers});
      if (reply) return reply(url,init);
      if (url.includes('broken')) return new Response('',{status:422});
      return Response.json({items:[{full_name:'a/b',stargazers_count:25,forks_count:4}],total_count:1});
    }});
  execute('background.js');
  const message=m=>new Promise(resolve=>assert.equal(listeners.message(m,{id:'gp'},resolve),true));
  return {data,listeners,requests,alarms,tabs,message,gp:context.GP,keys:context.GP.keys,today:context.GP.day(Date.now())};
}
test('packaged manifest links local scripts, CSS and all raster icons',()=>{
  const manifest=JSON.parse(readFileSync('extension/manifest.json'));
  assert.equal(manifest.manifest_version,3);
  assert.deepEqual(manifest.permissions,['storage','alarms']);
  assert.deepEqual(manifest.host_permissions,['https://api.github.com/*','https://github.com/*','https://raw.githubusercontent.com/librajz/gitpulse-extension/*','https://ipwho.is/*','https://my.ippure.com/*','https://speed.cloudflare.com/*']);
  assert.deepEqual(manifest.optional_host_permissions,['https://*/*']);
  assert(!manifest.optional_permissions && !manifest.content_scripts);
  assert.match(manifest.content_security_policy.extension_pages,/connect-src 'self' https:;/);
  assert.match(manifest.content_security_policy.extension_pages,/frame-src 'none'/);
  assert.doesNotMatch(JSON.stringify(manifest),/nativeMessaging|ip\.cn|ipip\.net|<all_urls>/);
  assert(!existsSync('extension/ip-reader.js'));
  assert(!manifest.content_security_policy.extension_pages.includes('clickhouse'));
  assert(!existsSync('extension/events.js'));
  const page=manifest.chrome_url_overrides.newtab;
  const html=readFileSync('extension/'+page,'utf8');
  const files=[...html.matchAll(/(?:src|href)="(.+?)"/g)].map(m=>m[1]);
  const lazy=['controls.js','qr-code.js','utilities.js','network.js','codec.js','ip-panel.js',
    'codec-panel.js','speed-panel.js','time-panel.js','code-panel.js'];
  const declared=Array.from(readFileSync('extension/toolbox.js','utf8').matchAll(/bundle\('([^']+)'/g),m=>m[1]);
  assert.deepEqual(declared.sort(),[...lazy].sort());
  assert(!lazy.some(file=>files.includes(file)));
  for(const file of [page,manifest.background.service_worker,...files,...lazy,...Object.values(manifest.icons)]) {
    assert(existsSync('extension/'+file),file);
    assert(!file.includes('fixture'));
    if(file.endsWith('.js')) assert.doesNotMatch(readFileSync('extension/'+file,'utf8'),
      /permissions\s*\.\s*request\s*\(|getUserMedia\(|sendNativeMessage\(|<iframe|\.clipboard\.read/);
  }
  assert(!/<script(?![^>]+src=)/.test(html));
});
test('v2 install preserves library, migrates snapshots and schedules once without an eager fetch',async()=>{
  const {data,listeners,requests,alarms,tabs,keys,today}=worker();
  data[keys.watch]=['test'];
  data[keys.favorites]=[{fullName:'a/b'}];
  data[keys.snapshots]={version:2,scopes:{global:{dates:{[today]:{last:{repos:{'a/b':[20,2]}}}}}}};
  data['gitpulse.cache.v2.obsolete']={items:[]};
  await listeners.install();
  await listeners.start();
  assert.equal(alarms.length,1);
  assert.equal(alarms[0].periodInMinutes,240);
  assert.equal(requests.length,0);
  assert.deepEqual(data[keys.live].rows['a/b'].slice(0,4),[20,2,20,2]);
  assert(!data['gitpulse.cache.v2.obsolete']);
  assert(!data[keys.snapshots]);
  assert.equal(data[keys.watch][0],'test');
  assert.equal(data[keys.favorites][0].fullName,'a/b');
  listeners.click();
  assert.deepEqual(tabs,['chrome-extension://gp/newtab.html']);
});
test('extension messaging handles errors, settings, force refresh, snapshots and cache clearing',async()=>{
  const {data,listeners,requests,message,keys}=worker();
  assert.equal(listeners.message({type:'query'},{id:'different'},()=>assert.fail()),false);
  assert.equal((await message({type:'unknown'})).ok,false);
  assert((await message({type:'settings',settings:{githubToken:'example-token',theme:'dark'}})).ok);
  assert.equal(data[keys.settings].theme,'dark');
  const m={type:'query',input:{keyword:'android'}};
  const res=await message(m);
  assert.equal(res.value.items[0].fullName,'a/b');
  assert(!JSON.stringify(res).includes('example-token'));
  assert.equal(requests[0].headers.Authorization,'Bearer example-token');
  await message(m);
  assert.equal(requests.length,1);
  await message({...m,force:true});
  assert.equal(requests.length,2);
  const bad=await message({type:'query',input:{keyword:'broken'}});
  assert.equal(bad.code,'query');
  assert.equal((await message({type:'snapshot'})).value.recorded,1);
  assert((await message({type:'clear'})).ok);
  assert(data[keys.history]);
  assert(!data[keys.recent]);
});

test('settings reschedule or disable background snapshots without fetching data',async()=>{
  const {listeners,alarms,message,requests}=worker();
  await listeners.start();
  await message({type:'settings',settings:{snapshotHours:2}});
  assert.equal(alarms[0].periodInMinutes,120);
  await message({type:'settings',settings:{snapshotHours:0}});
  assert.equal(alarms.length,0);
  assert.equal(requests.length,0);
});

test('weekly background collection uses seven full days',async()=>{
  const {message,alarms}=worker();
  assert((await message({type:'settings',settings:{snapshotHours:168}})).ok);
  assert.equal(alarms[0].periodInMinutes,10080);
});

test('timestamp verification reuses existing candidates and skips all-time totals',async()=>{
  const {message,requests}=worker();
  const input={keyword:'sample',period:'daily'};
  const {value}=await message({type:'query',input});
  const response=await message({type:'additions',input,items:value.items});
  assert(response.ok);
  assert.equal(response.value.items[0].counts.stars,null);
  assert.equal(response.value.warning,'incomplete');
  await message({type:'additions',input:{...input,period:'all'},items:value.items});
  assert.equal(requests.length,3);
  assert.equal((await message({type:'clear'})).ok,true);
});

test('manual foreground and background intervals stay independent',async()=>{
  const {message,alarms,requests,data,keys}=worker();
  const settings={snapshotMinutes:77,refreshMinutes:19};
  await message({type:'settings',settings});
  assert.equal(alarms[0].periodInMinutes,77);
  assert.equal(data[keys.settings].refreshMinutes,19);
  await message({type:'settings',settings:{...settings,backgroundEnabled:false}});
  assert.equal(alarms.length,0);
  assert.equal(data[keys.settings].snapshotMinutes,77);
  assert.equal(requests.length,0);
});

test('3.5.0 update discards obsolete event results but keeps GitHub snapshots, saved items and timers',async()=>{
  const {data,keys,listeners,requests,alarms,today}=worker();
  const old='gitpulse.events.v1.'+today+':0';
  const saved={
    [keys.settings]:{snapshotMinutes:90,snapshotMinutesUnit:60,refreshMinutes:37},
    [keys.favorites]:[{fullName:'test/favorite',stars:null,forks:null}],
    [keys.watch]:['agent'],[keys.folders]:['Work'],
    [keys.history]:{[today]:{'sample/repo':[3,1]}},
    [keys.live]:{date:today,rows:{'sample/repo':[4,1,3,1,Date.now()]}},
    [keys.totals]:{'sample/repo':[4,1,Date.now()]},
    [keys.cache+'sample']:{items:[{fullName:'sample/repo'}]}
  };
  Object.assign(data,structuredClone(saved),{[old]:{events:true}});
  await listeners.install();
  assert.equal(data[old],undefined);
  for (const [key,value] of Object.entries(saved)) assert.deepEqual(data[key],value);
  assert.equal(alarms[0].periodInMinutes,90);
  assert.equal(requests.length,0);
});

test('GitHub search and per-metric verification work together without mutating stored samples',async()=>{
  const {data,requests,message,gp,keys}=worker(url=>{
    if (url.includes('/stargazers')) return new Response('',{status:403});
    // Anchor the sample before the scan cutoff, even if the mock fetch is delayed.
    if (url.includes('/forks?')) return Response.json([{created_at:new Date(now).toISOString()}]);
    return Response.json({items:[{full_name:'sample/one',stargazers_count:40,forks_count:20}],total_count:1});
  });
  const input={keyword:'sample',period:'daily',metric:'stars'};
  const now=Date.now(),yesterday=gp.day(gp.shift(now,-1));
  data[keys.history]={[yesterday]:{'sample/one':[33,15,33,15,now-86400000]}};
  const {value:base}=await message({type:'query',input});
  const measured={type:'additions',input,items:base.items};
  const {value:result}=await message(measured);
  const verified=new Map(result.items.map(r=>['daily:'+r.fullName,{ts:result.ts,...r.counts}]));
  const row=gp.project(base,input,Date.now(),null,verified).items[0];
  assert.equal(row.change.stars,7);
  assert.equal(row.change.forks,1);
  assert.equal(row.origins.stars,'snapshot');
  assert.equal(row.origins.forks,'github');
  assert.equal(data[gp.plan(input).key].items[0].growth.daily.forks,5);
  await message(measured);
  assert.equal(requests.length,3);
});

test('custom source uses the isolated anonymous provider without GitHub credentials or snapshots',async()=>{
  const w=worker(()=>new Response('{"value":12}'));
  w.data[w.keys.settings]={githubToken:['mock','only'].join('-')};
  const message={type:'query',source:'feed',input:{url:'https://news.example.org/items'}};
  const result=await w.message(message);
  assert.equal(result.value.text,'{"value":12}');
  assert.equal(w.requests.length,1);
  assert.equal(w.requests[0].headers,undefined);
  assert.deepEqual(Object.keys(w.data),[w.keys.settings]);
  assert.equal((await w.message({...message,input:{url:'file:///tmp/example'}})).code,'url');
  assert.equal(w.requests.length,1);
});
test('unknown and mismatched data sources fail before issuing requests',async()=>{
  const w=worker();
  for (const [source,events,code] of [['github',true,'query'],['events',false,'query'],['unregistered',false,'unsupported']]) {
    const response=await w.message({type:'query',source,input:{events}});
    assert(!response.ok);
    assert.equal(response.code,code);
  }
  assert.equal(w.requests.length,0);
});
test('static event messages share one anonymous result and never create local repository snapshots',async()=>{
  const now=Date.now();
  const body={schema:1,coverage:'observed-public-events',globalComplete:false,timeZone:'Asia/Shanghai',
    generatedAt:new Date(now).toISOString(),startedAt:new Date(now-600000).toISOString(),
    collectedThrough:new Date(now).toISOString(),ingestedHours:1,minuteGapHours:[],
    periods:Object.fromEntries(['daily','weekly','monthly'].map(p=>[p,{start:new Date(now-3600000).toISOString(),
      partial:true,stars:[['1','public/observed',3,1]],forks:[['1','public/observed',3,1]]}]))};
  body.periods.daily.start=new Date(Date.parse(new Date(now+8*3600000).toISOString().slice(0,10)+'T00:00:00+08:00')).toISOString();
  const w=worker(url=>{assert.equal(url,'https://raw.githubusercontent.com/librajz/gitpulse-extension/rankings/snapshot.json');return Response.json(body);});
  const input={events:true,period:'daily',metric:'stars',limit:50};
  w.data[w.keys.settings]={githubToken:'mock-credential'};
  const [a,b]=await Promise.all([w.message({type:'query',input}),w.message({type:'query',source:'events',input:{...input,metric:'forks'}})]);
  assert(a.ok && b.ok);assert.equal(a.value.items[0].delta,3);assert.equal(b.value.items[0].delta,1);
  assert.equal(w.requests.length,1);assert(!w.requests[0].headers?.Authorization);
  await w.message({type:'additions',input,items:a.value.items});
  assert.equal(w.requests.length,1);assert(!w.data[w.keys.live]);assert(!w.data[w.keys.totals]);
  assert.equal(Object.keys(w.data).length,2);
});
