import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {Script} from 'node:vm';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

const {JSDOM}=createRequire(import.meta.url)(process.env.JSDOM_PATH || 'jsdom');
const read=path=>readFileSync(path,'utf8');
async function until(predicate) {
  const limit=Date.now()+3000;
  while (!predicate()) {
    if (Date.now()>limit) throw new Error('UI condition timed out: '+predicate);
    await wait(25);
  }
}
const scripts=['extension/runtime.js','extension/config.js','extension/core.js','extension/symbols.js','extension/graphics.js','extension/controls.js','extension/qr-code.js',
  'extension/utilities.js','extension/network.js','extension/codec.js','extension/ip-panel.js','extension/codec-panel.js','extension/speed-panel.js',
  'extension/time-panel.js','extension/code-panel.js','extension/toolbox.js','extension/boards.js',
  'extension/workspace.js','extension/workspace-editor.js','extension/feed-core.js','extension/feed-format.js',
  'extension/feed-panel.js','extension/feed-form.js','extension/feed-templates.js','extension/feed-groups.js',
  'extension/group-panel.js','extension/group-form.js','extension/deck-visual.js','extension/deck-transfer.js',
  'extension/deck-library.js','tests/fixture.js','extension/newtab.js']
  .map(path=>new Script(read(path),{filename:resolve(path)}));
async function app(t,prepare,eventBoards=false,ready=true) {
  // jsdom never loads subresources, and the only data source is the local fixture.
  const dom=new JSDOM(read('extension/newtab.html'),{runScripts:'outside-only',url:'https://offline.invalid/',pretendToBeVisual:true});
  const win=dom.window;
  t.after(()=>win.close());
  const doc=win.document;
  win.matchMedia=()=>({matches:false,addEventListener(){}});
  win.HTMLElement.prototype.scrollIntoView=()=>{};
  win.HTMLDialogElement.prototype.showModal=function(){ this.open=true; };
  win.HTMLDialogElement.prototype.close=function(){ this.open=false; };
  win.structuredClone=structuredClone;
  win.TextEncoder=TextEncoder;
  win.TextDecoder=TextDecoder;
  win.scrollTo=()=>{};
  for (const script of scripts.slice(0,-1)) script.runInContext(dom.getInternalVMContext());
  // Keep candidate-board regression cases isolated. Event integration below uses the real planner.
  if (!eventBoards) win.GP={...win.GP,boardPlan:input=>win.GP.plan(input)};
  prepare?.(win);
  scripts.at(-1).runInContext(dom.getInternalVMContext());
  const el=s=>{const e=doc.querySelector(s);assert.ok(e,'missing '+s);return e;};
  const click=(a,v='',prefix='')=>el(prefix+'[data-action="'+a+'"]'+(v?'[data-value="'+v+'"]':'')).click();
  const all=s=>Array.from(doc.querySelectorAll(s));
  const input=(s,value)=>{el(s).value=value;el(s).dispatchEvent(new win.Event('input',{bubbles:true}));};
  const submit=async(name)=>{
    if(name!==undefined)input('#editor input[name=name]',name);
    el(doc.querySelector('dialog[open]')?'#editor':'#rule-editor').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
    await wait(35);
  };
  await wait(180);
  if (ready) await until(()=>Array.from(doc.querySelectorAll('#top-rows,#list-rows,#watch-rows')).every(e=>!e.querySelector('.skeleton')));
  return {win,el,all,click,input,submit,keys:win.GP.keys,data:win.demo.data};
}
test('custom feeds preview, save, manually refresh and re-add without touching GitHub or saved credentials',async t=>{
  const {win,el,click,all,input,data,keys}=await app(t,w=>{w.demo.data[w.GP.keys.workspace]=[];});
  const edit=op=>el('[data-edit="'+op+'"]').click();
  const set=(key,value)=>input('[data-field="'+key+'"]',value);
  const pick=(name,key)=>el('[data-opt="'+name+'"][data-key="'+key+'"]').click();
  click('workspace');
  el('[data-edit=source][data-pick=json]').click();
  set('url','http://example.org');
  edit('save');
  assert.match(el('#validation').textContent,/HTTPS/);
  assert.equal(data[keys.feeds],undefined);
  set('title','My <b>list</b>');
  set('url','https://example.org/items.json');
  el('[data-test]').click();
  await until(()=>el('.source-preview').textContent.includes('没有匹配'));
  set('rules.items','data.items');
  set('rules.title','name');
  set('rules.value','score');
  set('rules.summary','author.name');
  await until(()=>all('.source-preview .feed-row').length===3);
  assert.equal(win.demo.feedCalls.length,1);
  pick('tab','style');
  pick('mode','cards');pick('full','full');pick('sort','value');
  set('limit','2');set('minutes','0');
  edit('save');
  await until(()=>all('.ws-feed .feed-cards a').length===2);
  assert.equal(win.demo.feedCalls.length,1);
  assert.equal(all('.ws-feed .ws-head b').length,0);
  assert.equal(el('.ws-feed h2').textContent,'My <b>list</b>');
  assert.equal(el('.ws-feed .feed-row strong').textContent,'426');
  assert.equal(el('.ws-feed .feed-row small').textContent,'开发者周刊');
  assert.equal(data[keys.feeds][0].minutes,0);
  assert.equal(data[keys.workspace][0].full,true);
  assert.equal(win.demo.calls.length,0);
  assert(!JSON.stringify(data[keys.feeds]).includes('开发者周刊'));
  const hits=win.demo.feedCalls.length;
  el('[data-feed=refresh]').click();
  await until(()=>win.demo.feedCalls.length===hits+1 && !el('[data-feed=refresh]').disabled);
  el('[data-feed=edit]').click();
  assert.equal(el('[data-field="rules.title"]').value,'name');
  edit('remove');edit('save');
  await until(()=>all('.ws-feed').length===0);
  assert.equal(data[keys.feeds].length,1);
  click('workspace');
  el('[data-edit=add][data-id^=feed-]').click();
  edit('save');
  await until(()=>all('.ws-feed a').length===2);
  el('[data-feed=edit]').click();
  el('[data-delete]').click();el('[data-delete]').click();edit('save');
  await until(()=>!data[keys.feeds].length);
  assert.equal(data[keys.workspace].length,0);
});
test('an RSS feed stays anonymous, renders escaped content and keeps its preview separate from other feeds',async t=>{
  const {win,el,click,all,input,data,keys}=await app(t,w=>{w.demo.data[w.GP.keys.workspace]=[];});
  click('workspace');
  el('[data-edit=source][data-pick=rss]').click();
  input('[data-field=url]','https://example.org/notes.xml');
  el('[data-test]').click();
  await until(()=>all('.source-preview .feed-row').length===3);
  el('[data-edit=source][data-pick=json]').click();
  assert.equal(el('.source-preview').textContent,'');
  input('[data-field=url]','https://example.org/items.json');
  input('[data-field="rules.value"]','data.count');
  el('[data-opt=tab][data-key=style]').click();
  el('[data-opt=mode][data-key=number]').click();
  el('[data-edit=save]').click();
  await until(()=>all('.ws-feed .feed-row').length===5);
  assert.equal(win.demo.feedCalls.length,2);
  assert.equal(el('.feed-number strong').textContent,'128');
  assert.equal(el('.feed-list a').href,'https://example.org/post/0');
  assert.equal(el('.feed-list a').rel,'noopener noreferrer');
  assert.equal(data[keys.feeds].length,2);
  const hits=win.demo.feedCalls.length;
  click('workspace');
  el('[data-edit=down]').click();el('[data-edit=save]').click();
  await until(()=>!el('dialog').open);
  assert.equal(win.demo.feedCalls.length,hits);
  click('refresh');
  await until(()=>win.demo.feedCalls.length===hits+2);
  assert.equal(win.demo.calls.length,0);
});
test('CORS fallback only requests a specific HTTPS host from a direct user action',async t=>{
  const prompts=[];
  const {win,el,click,input,all}=await app(t,w=>{
    w.chrome.permissions={request:async options=>{prompts.push(options);return false;}};
    w.demo.data[w.GP.keys.workspace]=[];
  });
  click('workspace');
  el('[data-edit=source][data-pick=rss]').click();
  input('[data-field=url]','https://news.example.org/feed');
  el('[data-test]').click();
  await until(()=>all('[data-grant]').length);
  assert.equal(prompts.length,0);
  el('[data-grant]').click();
  await until(()=>el('.source-preview').textContent.includes('未授予'));
  assert.equal(all('.source-preview [data-grant]').length,1);
  assert.deepEqual(structuredClone(prompts),[{origins:['https://news.example.org/*']}]);
  el('[data-edit=save]').click();
  await until(()=>all('.ws-feed [data-grant]').length);
  assert.equal(prompts.length,1);
  win.chrome.permissions.request=async()=>true;
  el('.ws-feed [data-grant]').click();
  await until(()=>win.demo.feedCalls.length===3);
});
test('feed session cache is bounded, re-used on reopen and retained on a transient error',async t=>{
  const session={};
  const {win,el,click,all}=await app(t,w=>{
    const id='feed-12345678';
    w.demo.data[w.GP.keys.workspace]=[{id}];
    w.demo.data[w.GP.keys.feeds]=[w.GPFeeds.normalize({id,kind:'rss',url:'https://example.org/news.xml'})];
    w.chrome.storage.session={get:async()=>structuredClone(session),set:async v=>Object.assign(session,structuredClone(v)),
      remove:async keys=>[keys].flat().forEach(k=>delete session[k])};
  });
  await until(()=>all('.feed-row').length===4);
  const value=Object.values(session)[0];
  assert.equal(value.rows.length,4);
  assert(!JSON.stringify(session).includes('<rss>'));
  click('nav','favorites');
  click('nav','overview');
  await until(()=>all('.feed-row').length===4);
  assert.equal(win.demo.feedCalls.length,1);
  const send=win.chrome.runtime.sendMessage;
  win.chrome.runtime.sendMessage=async m=>m.source==='feed'?{ok:false,code:'timeout'}:send(m);
  el('[data-feed=refresh]').click();
  await until(()=>all('.ws-feed .feed-status').length);
  assert.match(el('.feed-status').textContent,/已缓存/);
  assert.equal(all('.feed-row').length,4);
  el('[data-feed=edit]').click();
  el('[data-delete]').click();el('[data-delete]').click();el('[data-edit=save]').click();
  await until(()=>Object.keys(session).length===0);
});
test('an expired feed retries only when due, clears stale rows and ignores replies from previous mappings',async t=>{
  const {win,el}=await app(t,w=>{w.demo.data[w.GP.keys.workspace]=[];});
  let now=Date.now(),calls=0;
  const id='feed-abcdef1234',feed=win.GPFeeds.normalize({id,kind:'json',url:'https://example.org/list',minutes:5});
  const container=win.document.createElement('section');
  container.id=id;
  win.document.body.append(container);
  const pending=[];
  const panels=win.GPFeedPanels.create({clock:()=>now,t:zh=>zh,send:async()=>{
    calls++;
    const job=Promise.withResolvers();pending.push(job);return job.promise;
  }});
  t.after(()=>panels.clear());
  panels.mount([feed],true);
  await until(()=>calls===1);
  pending.shift().resolve({text:'[{"title":"original"}]'});
  await until(()=>container.textContent.includes('original'));
  now+=299999;
  panels.run();
  await wait(10);
  assert.equal(calls,1);
  now+=2;panels.run();
  await until(()=>calls===2);
  panels.mount([{...feed,rules:{title:'replacement'}}],true);
  await until(()=>calls===3);
  pending.pop().resolve({text:'[{"replacement":"new result"}]'});
  await until(()=>container.textContent.includes('new result'));
  pending.shift().resolve({text:'[{"title":"expired"}]'});
  await wait(10);
  assert.equal(el('#'+id+' b').textContent,'new result');
  now+=86400000;
  panels.run();
  await until(()=>calls===4);
  pending.shift().reject({code:'network'});
  await until(()=>container.textContent.includes('无法连接'));
  assert(!container.textContent.includes('new result'));
  panels.clear(true);
  assert.match(container.textContent,/刷新以加载/);
  panels.mount([],false);
  panels.run(true);
  await wait(5);
  assert.equal(calls,4);
});
test('feed saving rejects executable paths and ignores late previews after editing the URL',async t=>{
  const job=Promise.withResolvers();
  const {el,click,input,all,data,keys}=await app(t,w=>{
    w.demo.data[w.GP.keys.workspace]=[];
    const original=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async msg=>msg.source==='feed'?job.promise:original(msg);
  });
  click('workspace');
  el('[data-edit=source][data-pick=json]').click();
  input('[data-field=url]','https://example.org/old');
  el('[data-test]').click();
  input('[data-field=url]','https://example.org/new');
  job.resolve({ok:true,value:{text:'[{"title":"old response"}]'}});
  await wait(20);
  assert.equal(el('.source-preview').textContent,'');
  input('[data-field="rules.title"]','constructor.name');
  el('[data-edit=save]').click();
  assert.match(el('#validation').textContent,/路径/);
  assert.equal(data[keys.feeds],undefined);
  el('[data-edit=close]').click();
  assert.equal(all('dialog[open]').length,0);
});
test('workspace changes are staged, keyboard-sortable, escaped, saved once and resettable',async t=>{
  const {win,el,all,click,input,data,keys}=await app(t);
  const action=(op,id)=>el((id?'[data-id="'+id+'"] ':'')+'[data-edit="'+op+'"]').click();
  const list=()=>all('.ws-row').map(row=>row.dataset.id);
  const panel=()=>el('dialog');
  const before=structuredClone(data[keys.favorites]);
  const requests=win.demo.calls.length;
  assert.equal(el('.brand b').textContent,'DevDeck');
  click('workspace');
  assert.deepEqual(list(),['summary','top','watch','list']);
  action('remove','watch');
  action('close');
  assert.equal(data[keys.workspace],undefined);
  assert(el('.board.watch'));
  click('workspace');
  action('select','watch');
  input('.ws-config input','<b>test</b>');
  el('[data-edit=width][data-pick=full]').click();
  el('[data-id=watch] [data-edit=drag]').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Home',bubbles:true}));
  assert.equal(list()[0],'watch');
  action('remove','list');
  el('[data-edit=add][data-id=tools]').click();
  el('[data-edit=items][data-pick=ip]').click();
  action('up','tools');
  action('down','tools');
  action('save');
  await until(()=>!panel().open);
  assert.deepEqual(Array.from(data[keys.workspace],row=>row.id),['watch','summary','top','tools']);
  assert.equal(el('.watch h2').textContent,'<b>test</b>');
  assert.equal(all('.watch h2 b,.listing,.ws-tools [data-value=ip]').length,0);
  assert.equal(all('.ws-shortcuts button').length,5);
  assert.deepEqual(structuredClone(data[keys.favorites]),before);
  assert.equal(win.demo.calls.length,requests);
  click('workspace');action('reset');action('save');
  await until(()=>!panel().open);
  assert(el('.listing'));
  assert.equal(all('.boards .board').length,2);
  assert.equal(all('.ws-shortcuts').length,0);
});
test('workspace only queries required sources and renders temporary search without restoring removed lists',async t=>{
  const {win,el,all,click,input,keys,data}=await app(t,w=>{
    w.demo.data[w.GP.keys.workspace]=[{id:'tools',items:['json']},{id:'favorites',sort:'stars'},{id:'summary',items:['saved']}];
  });
  assert.equal(win.demo.calls.length,0);
  assert.equal(all('.ws-shortcuts button').length,1);
  assert.equal(all('.ws-repo').length,3);
  assert.equal(all('.summary .card').length,1);
  assert.equal(all('.board,.listing').length,0);
  input('#q','react');
  el('#search').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>win.demo.calls.some(r=>r.keyword==='react'));
  assert(el('.listing .remote'));
  click('reset','list');
  assert.equal(all('.listing').length,0);
  assert.equal(data[keys.workspace].length,3);
  click('workspace');
  el('[data-edit=select][data-id=favorites]').click();
  el('[data-edit=limit][data-pick="5"]').click();
  el('[data-edit=sort][data-pick=recent]').click();
  el('[data-edit=save]').click();
  await until(()=>all('.ws-repo').length===5);
});
test('workspace handles empty layouts and a failed storage write without losing drafts',async t=>{
  const {win,el,all,click,data,keys}=await app(t,w=>{w.demo.data[w.GP.keys.workspace]=[];});
  assert.equal(win.demo.calls.length,0);
  click('workspace');
  const op=s=>el('[data-edit='+s+']').click();
  el('[data-edit=add][data-id=summary]').click();
  for(const name of ['forks','repos','saved','stars'])el('[data-pick='+name+']').click();
  assert.equal(all('.ws-picks [aria-pressed=true]').length,1);
  const local=win.chrome.storage.local,save=local.set;
  local.set=async()=>{throw Error('offline');};
  op('save');
  await until(()=>el('#validation').textContent.includes('保存失败'));
  assert.equal(data[keys.workspace].length,0);
  local.set=save;
  op('save');
  await until(()=>all('.summary .card').length===1);
  await until(()=>win.demo.calls.length>0);
  assert.equal(all('.board.top,.listing').length,0);
  click('workspace');
  el('[data-edit=add][data-id=top]').click();
  el('[data-pick=forks]').click();
  op('save');
  await until(()=>all('.board.top .metrics .selected')[0]?.textContent.includes('Fork'));
  assert.equal(data[keys.view].topMetric,'forks');
  assert.equal(data[keys.workspace].length,2);
});
test('workspace drag preview can cancel safely or commit with a pointer without extra reads',async t=>{
  const {win,el,click,all}=await app(t);
  click('workspace');
  const order=el('.ws-order'),list=()=>all('.ws-row').map(row=>row.dataset.id);
  const before=list();
  const handle=el('.ws-row[data-id=list] [data-edit=drag]');
  handle.setPointerCapture=()=>{};
  all('.ws-row').forEach((row,i)=>Object.defineProperty(row,'offsetTop',{value:i*50}));
  const pointer=(clientY,id=1)=>({target:handle,button:0,pointerId:id,clientY,preventDefault(){}});
  order.onpointerdown(pointer(165));
  order.onpointermove(pointer(65));
  await wait(25);
  assert(order.classList.contains('moving'));
  order.onpointercancel(pointer(65));
  assert.deepEqual(list(),before);
  assert(!order.classList.contains('moving'));
  order.onpointerdown(pointer(165));
  const cancel=new win.Event('cancel',{cancelable:true});
  el('dialog').dispatchEvent(cancel);
  assert(cancel.defaultPrevented);
  order.onpointerdown(pointer(165));
  order.onpointerup(pointer(65,2));
  order.onpointerup(pointer(65));
  assert.deepEqual(list(),['summary','list','top','watch']);
  el('[data-id=list] [data-edit=select]').click();
  const title=el('.ws-config input');
  title.value='Code';title.dispatchEvent(new win.Event('input',{bubbles:true}));
  title.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  await until(()=>all('.listing h2 span')[0]?.textContent==='Code');
});
test('cold workspace schedules feed-core before the format decoder without async execution',async t=>{
  const {all}=await app(t,w=>{
    const id='feed-12345678';
    w.demo.data[w.GP.keys.workspace]=[{id}];
    w.demo.data[w.GP.keys.feeds]=[{id,kind:'rss',url:'https://example.org/news.xml',rules:{},title:'News'}];
    w.GPFeeds=w.GPFeedFormat=w.GPFeedPanels=undefined;
  });
  const bundles=all('script[src*="/feed-"]');
  assert.deepEqual(bundles.map(s=>s.src.split('/').pop()),['feed-core.js','feed-format.js','feed-panel.js']);
  for(const script of bundles)assert.equal(script.async,false);
  bundles[0].onerror();
  await until(()=>all('.ws-feed button[data-action=refresh]').length>0);
});
test('workspace editor loads on demand and a delayed open cannot replace navigation',async t=>{
  const {win,el,all,click}=await app(t);
  const panel=win.GPWorkspaceEditor;
  win.GPWorkspaceEditor=undefined;
  click('workspace');
  const script=el('script[src$="/workspace-editor.js"]');
  click('nav','favorites');
  win.GPWorkspaceEditor=panel;
  script.onload();
  await wait(20);
  assert.equal(all('dialog[open]').length,0);
  assert(el('.manager'));
});
test('workspace follows another tab without persisting the incoming layout',async t=>{
  let change;
  const {win,click,all,keys,data}=await app(t,w=>{
    w.chrome.storage.onChanged={addListener:f=>{change=f;}};
  });
  const writes=win.demo.calls.length;
  change({[keys.workspace]:{newValue:[{id:'tools'}]}},'local');
  assert.equal(all('.ws-tools').length,1);
  assert.equal(data[keys.workspace],undefined);
  click('refresh');
  await wait(50);
  assert.equal(win.demo.calls.length,writes);
  change({[keys.workspace]:{}},'local');
  assert.equal(all('.summary .card').length,4);
});
test('default event boards share one static result, keep null totals, skip verification and switch locally',async t=>{
  const {win,all,el,click}=await app(t,w=>{
    w.demo.data[w.GP.keys.watch]=[];
    w.demo.data[w.GP.keys.settings]={autoRefresh:false};
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      if (m.type!=='query' || !m.input.events) return send(m);
      w.demo.calls.push(m.input);
      const growth={daily:{stars:300,forks:70,partial:true},weekly:{stars:500,forks:90,partial:true},monthly:{stars:800,forks:120,partial:true}};
      const items=Array.from({length:50},(_,i)=>({fullName:'event/repo-'+i,stars:null,forks:null,series:[],topics:[],language:'',
        growth:Object.fromEntries(Object.entries(growth).map(([k,v])=>[k,{...v,stars:v.stars-i,forks:v.forks-i}]))}));
      return {ok:true,value:w.GP.project({source:'events',items,ts:Date.now(),eventStatus:'ready',eventMeta:{partial:true,
        collectedThrough:new Date().toISOString(),timeZone:'Asia/Shanghai'},eventDate:new Date(Date.now()+8*3600000).toISOString().slice(0,10)},m.input)};
    };
  },true);
  await until(()=>all('#top-rows .entry').length===10);
  assert.equal(win.demo.calls.length,1);
  assert.equal(all('#top-rows .entry').length,10,el('#top-rows').innerHTML);
  assert.equal(all('#list-rows .entry').length,20);
  assert.equal(all('#top-rows .stars small').length,0);
  assert.equal(el('#top-rows .stars .delta').dataset.source,'event-partial');
  assert.equal(el('#top-rows .stars .delta').textContent,'≈+300');
  assert.equal(win.demo.checks.length,0);
  assert.match(el('.method-link').textContent,/公开事件/);
  click('choose','weekly','.period-bar ');
  await until(()=>all('#top-rows .stars .delta')[0]?.textContent==='≈+500');
  assert.equal(win.demo.calls.length,2);
  click('choose','daily','.period-bar ');
  await until(()=>all('#top-rows .stars .delta')[0]?.textContent==='≈+300');
  assert.equal(win.demo.calls.length,2);
  click('detail','event/repo-0','#top-rows ');
  assert(!el('dialog').textContent.includes('历史数据不足'));
  assert.match(el('dialog').textContent,/OpenDigger/);
});
test('an unpublished event board stays collecting without candidate substitution or false zeros',async t=>{
  const {win,all,el}=await app(t,w=>{
    w.demo.data[w.GP.keys.watch]=[];
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>m.type==='query'?
      (w.demo.calls.push(m.input),{ok:true,value:{source:'events',ts:Date.now(),items:[],eventStatus:'preparing'}}):send(m);
  },true);
  assert.equal(win.demo.calls.length,1);
  assert(win.demo.calls.every(c=>c.events));
  assert.equal(all('#top-rows .entry,#list-rows .entry').length,0);
  assert.match(el('#top-rows').textContent,/采集中/);
  assert.equal(all('.summary strong')[0].textContent,'—');
});
test('keyword event requests include every configured term and preserve cumulative display',async t=>{
  const {win,all,el,click}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      if(m.type!=='query' || !m.input.events)return send(m);
      w.demo.calls.push(m.input);
      const growth={daily:{stars:8,forks:3,partial:true},weekly:{stars:20,forks:9,partial:true},monthly:{stars:50,forks:18,partial:true}};
      return {ok:true,value:w.GP.project({source:'events',ts:Date.now(),items:[{fullName:'demo/engine',stars:120,forks:30,
        description:'AI engine',language:'Python',topics:['rag'],series:[1,4,8],growth}],more:false,eventStatus:'ready',
        eventDate:new Date(Date.now()+8*3600000).toISOString().slice(0,10),eventMeta:{keyword:!!m.input.terms,
          metadataPending:0,collectedThrough:new Date().toISOString(),partial:true}},m.input)};
    };
  },true);
  assert.equal(win.demo.calls.length,2);
  assert(win.demo.calls.every(c=>c.events && !c.keyword));
  assert.deepEqual(Array.from(win.demo.calls.find(c=>c.terms).terms),['AI','agent','rag','llm']);
  assert.equal(el('#watch-rows .stars small').textContent,'120');
  assert.equal(el('#watch-rows .stars .delta').textContent,'≈+8');
  click('word','rag');
  await until(()=>win.demo.calls.some(c=>c.selected==='rag'));
  assert.equal(all('#watch-rows .partial-note').length,0);
  assert.equal(win.demo.checks.length,0);
});
test('about lives in a separate settings tab with repository, release and privacy links',async t=>{
  const {click,all,el,win}=await app(t);
  click('settings');
  assert.equal(all('.pref-tabs [role=tab]').length,4);
  click('pref-tab','3');
  assert(!el('#pref-3').hidden);assert(el('#pref-0').hidden);
  assert(all('#pref-3 a').some(a=>a.href==='https://github.com/librajz/devdeck-extension'));
  assert(all('#pref-3 a').every(a=>a.rel.includes('noopener')));
  assert.match(el('#release-info').textContent,/DevDeck 1.0.0/);
  el('#pref-tab-3').dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  assert(!el('#pref-0').hidden);
});
test('settings show real indexing progress and conditional ETA without adding configurable fields',async t=>{
 const {click,el}=await app(t,w=>{
  const send=w.chrome.runtime.sendMessage;
  w.chrome.runtime.sendMessage=async m=>{
   const result=await send(m);
   if(m.type==='query'&&m.input.events){
    result.value.eventMeta={repositories:1000,metadataRepositories:300,metadataPending:700,
     metadataUnindexed:695,metadataUnavailable:5,metadataProgress:{status:'estimated',etaHours:3.4}};
   }
   return result;
  };
 },true);
 click('settings');click('pref-tab','2');
 assert.equal(el('#metadata-progress progress').value,300);
 assert.equal(el('#metadata-progress progress').max,1000);
 assert.match(el('#metadata-progress').textContent,/695/);
 assert.match(el('#metadata-progress').textContent,/4 小时/);
 assert.match(el('.metadata-caption').title,/不可访问：5/);
 assert.equal(el('#metadata-progress').querySelector('input'),null);
 await until(()=>el('#release-info').textContent.includes('当前发布 1.0.0'));
});
test('one period for all three panels, filters, remote search and out-of-order replies',async t=>{
  const {win,el,all,click,input}=await app(t);
  await until(()=>all('.entry').length===40);
  assert.equal(all('.entry').length,40);
  assert.equal(all('.summary .card').length,4);
  assert.equal(all('.board').length,2);
  const calls=win.demo.calls.length;
  input('#q','deepseek');
  assert.equal(all('.entry').length,2);
  assert.equal(win.demo.calls.length,calls);
  input('#q','');
  click('filter-text');
  input('#local','markitdown');
  assert.equal(all('#list-rows .entry').length,1);
  assert.equal(all('#top-rows .entry').length,10);
  click('filter-text');
  assert.equal(all('.period').length,1);
  assert.equal(calls,3);
  assert.equal(el('#top-rows .stars .delta').textContent,'+847');
  assert.equal(el('#list-rows .forks .delta').textContent,'+68');
  click('choose','weekly','.period-bar ');
  assert.equal(all('.skeleton').length,0);
  assert.equal(el('#top-rows .repo').textContent,'mui/material-ui');
  assert.equal(el('#top-rows .stars .delta').textContent,'+2.7k');
  assert.equal(win.document.activeElement.dataset.value,'weekly');
  await wait(230);
  click('choose','monthly','.period-bar ');
  await wait(750);
  assert.equal(el('#top-rows .repo').textContent,'mui/material-ui');
  assert.equal(el('#list-rows .entry').dataset.name,'mui/material-ui');
  assert.match(el('#list-rows .repo small').textContent,/React/);
  assert.equal(el('#watch-rows .repo > span:last-child').textContent,'FlagOpen/FlagEmbedding');
  assert.equal(el('#list-rows .stars .delta').textContent,'+9k');
  input('#q','error');
  el('#search').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
  await until(()=>!all('#list-rows .skeleton').length);
  assert.match(el('#list-rows').textContent,/无法连接/);
  assert.equal(all('#watch-rows .entry').length,10);
  click('reset','list');
  await until(()=>all('#list-rows .entry').length>0);
  assert.equal(all('#list-rows .entry').length,20);
});
test('all keywords by default, add in place on Enter or blur, cancel, remove and return to all',async t=>{
  const {win,el,keys,all,data,click,input}=await app(t,w=>w.demo.data[w.GP.keys.view]={watchKeyword:'agent'});
  assert.equal(el('.chips .selected').textContent,'全部');
  assert.equal(new Set(win.demo.calls.filter(c=>c.keyword).map(c=>c.keyword)).size,1);
  const key=k=>el('#word-input').dispatchEvent(new win.KeyboardEvent('keydown',{key:k,bubbles:true}));
  click('new-word');
  assert(!el('dialog').open);
  assert.equal(all('.chips .chip').length,5);
  input('#word-input','ai');key('Enter');
  assert.match(el('#toast').textContent,/已存在/);
  click('new-word');input('#word-input','topic:llm');key('Enter');
  await until(()=>all('.chips .word').length===5);
  assert.equal(data[keys.watch].at(-1),'topic:llm');
  click('new-word');input('#word-input',' hello  world ');el('#word-input').blur();
  await until(()=>all('.chips .word').length===6);
  assert.equal(data[keys.watch].at(-1),'hello world');
  click('new-word');input('#word-input','ignored');key('Escape');
  assert.equal(all('#word-input').length,0);
  click('edit-word');
  assert.equal(all('.word .remove-word').length,6);
  click('delete-word','agent');
  await until(()=>all('.word .remove-word').length===5);
  assert(!data[keys.watch].includes('agent'));
  click('edit-word');
  assert.equal(all('.remove-word').length,0);
  click('word','rag');
  click('nav','favorites');click('nav','overview');
  assert.equal(el('.chips .selected').textContent,'全部');
});
test('star, new folder, rename, move, delete without destroying bookmarks and unstar',async t=>{
  const {keys,data,click,submit,all}=await app(t);
  const name='deepseek-ai/DeepSeek-R1';
  click('favorite',name,'.listing ');
  await submit('测试');
  assert.equal(data[keys.favorites].find(x=>x.fullName===name).category,'测试');
  click('folder','测试','aside ');
  assert.equal(all('.fav').length,1);
  click('edit-folder','测试');
  await submit('重命名');
  assert.equal(data[keys.favorites].find(x=>x.fullName===name).category,'重命名');
  click('delete-folder','重命名');
  await submit();
  assert.equal(data[keys.favorites].find(x=>x.fullName===name).category,'未分类');
  click('favorite',name);
  click('use-folder','工作');
  await submit();
  assert.equal(data[keys.favorites].find(x=>x.fullName===name).category,'工作');
  click('favorite',name);
  click('remove',name);
  await wait(40);
  assert(!data[keys.favorites].some(x=>x.fullName===name));
  click('new-folder');
  await submit('研究');
  assert(data[keys.folders].includes('研究'));
  assert.equal(data[keys.watch].length,4);
});
test('settings, language filter, navigation, dark mode and stored token privacy',async t=>{
  const {el,all,keys,data,click,submit,input,win}=await app(t,w=>{w.demo.data[w.GP.keys.settings]={githubToken:'example-token'};});
  click('density');
  click('theme');
  await wait(50);
  assert.equal(win.document.documentElement.dataset.theme,'dark');
  click('settings');
  assert(!el('dialog').innerHTML.includes('example-token'));
  el('input[name=uiLang][value=en]').click();
  click('pref-tab','1');
  el('input[name=defaultMetric][value=forks]').click();
  await submit();
  assert.equal(data[keys.settings].uiLang,'en');
  assert.equal(data[keys.settings].githubToken,'example-token');
  assert.equal(el('html').lang,'en');
  click('nav','apps');
  await wait(100);
  click('filter','apps');
  input('.picker input[name=lang]','Rust');
  await submit();
  await until(()=>all('.listing .entry').length===1);
  assert.equal(all('.listing .entry').length,1);
  assert.equal(data[keys.view].appsLanguage,'Rust');
  assert.equal(win.document.querySelector('[data-action=columns]'),null);
  assert.ok(el('.detailed small'));
  click('nav','favorites');
  assert.equal(all('.fav').length,7);
});
test('empty keywords, fresh cache, escaped strings and malformed stored data',async t=>{
  const {all,el,win,click,submit}=await app(t,w=>{
    const {keys}=w.GP;
    w.demo.data[keys.watch]=[];
    w.demo.data[keys.favorites]=[{fullName:'javascript:foo'},{fullName:'a/b',description:'<img onerror=alert(1)>'}];
    w.demo.data[keys.folders]=['<svg onload=alert(2)>'];
    const key=w.GP.plan({}).key;
    w.demo.data[key]={ts:Date.now(),items:[{fullName:'abc/def',stars:800,forks:2,series:[200,800]}],stats:[],basis:'all'};
  });
  assert.equal(win.demo.calls.length,1);
  assert.equal(win.demo.calls[0].period,'all');
  assert(el('#watch-rows').textContent.includes('还没有'));
  assert.equal(all('[onload],[onerror]').length,0);
  click('nav','favorites');
  assert.equal(all('.fav').length,1);
  assert.equal(all('.fav [onerror]').length,0);
  click('nav','overview');
  click('new-word');
  el('#word-input').value='"><img onerror=alert(1)>';
  el('#word-input').dispatchEvent(new win.Event('input',{bubbles:true}));
  el('#word-input').blur();
  await wait(50);
  assert.equal(all('[onerror]').length,0);
});
test('stale cached rows appear before revalidation settles and survive a failed query',async t=>{
  let release;
  const {el,all}=await app(t,w=>{
    const {keys}=w.GP;
    w.demo.data[keys.watch]=[];
    const key=w.GP.plan({}).key;
    w.demo.data[key]={ts:Date.now()-7200000,items:[{fullName:'abc/def',stars:82,forks:2,series:[70,82]}],stats:[],basis:'all'};
    const pending=new Promise(resolve=>{release=()=>resolve({ok:false,code:'timeout'});});
    w.chrome.runtime.sendMessage=()=>pending;
  });
  assert.equal(el('#top-rows .repo > span:last-child').textContent,'abc/def');
  assert.equal(all('.warning').length,0);
  release();
  await until(()=>all('.warning').length===2);
  assert.match(el('#top-rows .warning').textContent,/连接超时.*已显示缓存/);
  assert.equal(el('#list-rows .repo > span:last-child').textContent,'abc/def');
  assert.equal(el('#status').textContent,'部分数据未更新');
  assert(el('#status').classList.contains('outdated'));
});
test('drawer, history, copy and favorite use loaded data without issuing a query',async t=>{
  const {el,win,click,input,submit,data,keys}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={autoRefresh:false};
  });
  const calls=win.demo.calls.length;
  let link;
  win.navigator.clipboard={writeText:async value=>{link=value;}};
  const repo='deepseek-ai/DeepSeek-R1';
  click('detail',repo,'.listing ');
  assert(el('dialog').open);
  assert.equal(el('.repo-heading strong').textContent,repo);
  assert.match(el('output').textContent,/192,000 Star/);
  const endX=Number(el('.plot circle').getAttribute('cx'));
  input('#sample','0');
  assert.match(el('output').textContent,/1 \/ 14/);
  assert(Number(el('.plot circle').getAttribute('cx'))<endX);
  click('copy',repo);
  await wait(15);
  assert.equal(link,'https://github.com/'+repo);
  click('favorite',repo,'dialog ');
  click('use-folder','工作');
  assert.equal(el('dialog .chip.selected').textContent,'工作');
  await submit();
  assert.equal(data[keys.favorites].find(r=>r.fullName===repo).category,'工作');
  assert.match(el('#toast').textContent,/已收藏/);
  assert.equal(win.demo.calls.length,calls);
});
test('view preferences persist, density supports keyboard selection and search shortcuts work',async t=>{
  const {el,win,click,keys,data}=await app(t);
  function key(key,options={}) {
    win.document.activeElement.dispatchEvent(new win.KeyboardEvent('keydown',{key,bubbles:true,...options}));
  }
  click('drawer');
  assert(el('body').classList.contains('collapsed'));
  assert.equal(data[keys.view].collapsed,true);
  click('density');
  assert(!el('#density-menu').hidden);
  key('ArrowUp');
  assert.equal(win.document.activeElement.dataset.value,'compact');
  click('set-density','compact');
  assert.equal(el('body').dataset.density,'compact');
  assert.equal(data[keys.view].density,'compact');
  click('density');
  key('Escape');
  assert(el('#density-menu').hidden);
  assert.equal(win.document.querySelector('[data-action=columns]'),null);
  assert(el('.listing .repo small'));
  key('k',{metaKey:true});
  assert.equal(win.document.activeElement.id,'q');
  click('filter-text');
  key('Escape');
  assert(el('#quick-filter').hidden);
});
test('a local text reset keeps the category, and the table can be sorted or filtered independently',async t=>{
  const {el,click,input,all,keys,data,win,submit}=await app(t);
  click('choose','web','.listing ');
  await until(()=>all('#list-rows .entry').length>0);
  const calls=win.demo.calls.length;
  click('filter-text');
  input('#local','no-such-record');
  click('clear-text','list');
  assert.equal(win.demo.calls.length,calls);
  assert.equal(el('.platforms .selected').dataset.value,'web');
  click('choose','forks','.listing ');
  await until(()=>all('#list-rows .entry').length>0);
  assert.equal(data[keys.view].listMetric,'forks');
  assert.equal(data[keys.view].topMetric,'stars');
  click('filter','list');
  input('.picker input[name=lang]','Go');
  await submit();
  await until(()=>!all('#list-rows .skeleton').length);
  click('clear-lang','list');
  await until(()=>all('#list-rows .entry').length>0);
  assert.equal(data[keys.view].listLanguage,'all');
});
test('app rules are edited on the apps page and survive settings resets',async t=>{
  const {el,all,click,input,submit,win,keys,data}=await app(t,w=>{w.demo.data[w.GP.keys.favorites]=[];});
  assert.equal(all('aside [data-action=app],aside [data-action=expand][data-value=apps]').length,0);
  assert.equal(all('aside [data-action=folder]').length,0);
  click('favorite','deepseek-ai/DeepSeek-R1','.listing ');
  await submit('');
  assert.equal(data[keys.folders].length,0);
  click('nav','apps');
  const cats=()=>all('.platforms button').map(b=>b.dataset.value);
  assert.deepEqual(cats(),['android','ios','web','linux']);
  click('manage-rules');
  assert.equal(el('dialog').open,false);
  input('.rule-name','Web');input('.rule-query','topic:llm language:Python');
  click('choose','ios','.platforms ');
  click('filter-text');click('filter-text');
  assert.equal(el('.rule-query').value,'topic:llm language:Python');
  await submit();
  assert.match(el('#rule-editor [role=alert]').textContent,/不重复/);
  input('.rule-name','<AI>');await submit();
  const id=data[keys.settings].rules[0].id;
  assert.equal(cats().length,5);
  click('choose',id,'.platforms ');
  await until(()=>win.demo.calls.some(c=>c.keyword==='topic:llm language:Python'));
  assert.equal(el('.platforms .selected').textContent,'<AI>');
  assert.equal(all('.platforms ai').length,0);
  click('settings');
  assert.equal(all('.settings .rule-row').length,0);
  assert.equal(all('#pref-tab-3').length,1);
  click('defaults');await submit();
  assert.equal(data[keys.settings].rules[0].id,id);
  click('manage-rules');click('add-rule');
  assert.equal(all('.rule-name').length,2);
  click('cancel-rules');
  click('manage-rules');input('.rule-name','模型');input('.rule-query','topic:models');
  await submit();
  await until(()=>win.demo.calls.some(c=>c.keyword==='topic:models'));
  assert.equal(el('.platforms .selected').textContent,'模型');
  click('manage-rules');click('delete-rule');await submit();
  assert.equal(data[keys.view].appsCategory,'android');
  assert.equal(cats().length,4);
});
test('combined board projects every keyword before truncation and switches from cache',async t=>{
  const {win,click,el,all}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={watchCount:2};
    w.demo.data[w.GP.keys.watch]=['AI','topic:mobile'];
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      const response=await send(m);
      if (m.type==='query' && m.input.keyword) {
        const b=m.input.keyword==='topic:mobile';
        const row=(fullName,n)=>({fullName,stars:n,forks:n,growth:{daily:{stars:n,forks:n}}});
        response.value.items=[row(b?'demo/Shared':'demo/shared',99),row(b?'demo/mobile':'demo/ai',b?100:15)];
        response.value.more=false;
      }
      return response;
    };
  });
  const names=()=>all('#watch-rows .entry').map(e=>e.dataset.name.toLowerCase());
  assert.deepEqual(names(),['demo/mobile','demo/shared']);
  const calls=win.demo.calls.length;
  click('word','AI');
  await until(()=>names().includes('demo/ai'));
  click('word','AI');
  click('word','','.chips ');
  await until(()=>names()[0]==='demo/mobile');
  assert.equal(el('.chips .selected').textContent,'全部');
  assert.equal(win.demo.calls.length,calls);
});
test('a failed keyword does not hide successful results',async t=>{
  const {click,el,all}=await app(t,w=>w.demo.data[w.GP.keys.watch]=['AI','error in:name']);
  assert.equal(all('#watch-rows .entry').length,10);
  assert.equal(all('#watch-rows .warning').length,1);
  click('word','AI');
  await until(()=>all('#watch-rows .warning').length===0);
  assert.equal(el('.chips .selected').textContent,'AI');
});
test('late responses cannot replace a selected keyword or clear a draft',async t=>{
  let release;
  const gate=new Promise(resolve=>release=resolve);
  const {win,el,all,click,input}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    w.demo.data[w.GP.keys.watch]=['AI','slow'];
    w.chrome.runtime.sendMessage=async m=>{
      if (m.type==='query' && m.input.keyword==='AI OR slow') {
        await gate;
        return {ok:true,value:{ts:Date.now(),items:[],source:'search'}};
      }
      return send(m);
    };
  },false,false);
  click('word','AI');
  click('new-word');input('#word-input','draft');
  release();
  await until(()=>!el('[data-action=refresh]').disabled);
  assert.equal(el('.chips .selected').textContent,'AI');
  assert.equal(el('#word-input').value,'draft');
  assert.equal(win.document.activeElement.id,'word-input');
  assert.equal(all('#watch-rows .entry').length,10);
});
test('the aggregate reuses the combined cache and does not preload the single-keyword searches',async t=>{
  const {win,el,all}=await app(t,w=>{
    w.demo.data[w.GP.keys.watch]=['one','two'];
    const {key}=w.GP.watchQueries(['one','two'],{pageSize:10})[0];
    w.demo.data[key]={ts:Date.now(),source:'search',items:['one','two'].map((keyword,i)=>
      ({fullName:'repo/'+keyword,stars:100,forks:20,growth:{daily:{stars:i+1,forks:0}}}))};
  });
  assert.equal(win.demo.calls.filter(c=>c.keyword).length,0);
  assert.equal(all('#watch-rows .entry').length,2);
  assert.equal(el('#watch-rows .entry').dataset.name,'repo/two');
  assert.equal(Object.keys(win.demo.data).filter(k=>k.startsWith(win.GP.keys.cache)).length,1);
});
test('OR rejection falls back once, advanced filters stay scoped and failures do not trigger a burst',async t=>{
  const {win,el,all}=await app(t,w=>{
    w.demo.data[w.GP.keys.watch]=['one','two','topic:mobile language:Java'];
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      if (m.type==='query'&&m.input.keyword==='one OR two') return {ok:false,code:'query'};
      return send(m);
    };
  });
  assert.equal(all('#watch-rows .entry').length,10);
  assert.equal(all('#watch-rows .warning').length,0);
  const words=win.demo.calls.filter(c=>c.keyword).map(c=>c.keyword);
  assert.deepEqual(Array.from(words),['topic:mobile language:Java','one','two']);
  assert(!words.some(q=>q.includes('OR topic:')));
  assert.equal(el('.chips .selected').textContent,'全部');
});
test('leaving a single keyword during the debounce cancels its pending search',async t=>{
  const {win,click,el}=await app(t);
  const before=win.demo.calls.length;
  click('word','agent');
  click('word','','.chips ');
  await wait(160);
  assert.equal(win.demo.calls.length,before);
  assert.equal(el('.chips .selected').textContent,'全部');
});
test('an incomplete OR search stays explicitly partial, never retries as individual keywords',async t=>{
  const {win,all}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      const r=await send(m);
      if (m.type==='query' && m.input.keyword.includes(' OR ')) r.value.warning='partial';
      return r;
    };
  });
  assert.equal(win.demo.calls.filter(c=>c.keyword).length,1);
  assert.equal(all('#watch-rows .warning').length,1);
});
test('partial results keep a compact expandable explanation and preserve its state on updates',async t=>{
  const {win,all,el,click}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      const r=await send(m);
      if (m.type==='query' && m.input.keyword.includes(' OR ')) r.value.warning='partial';
      return r;
    };
  });
  const details=el('#watch-rows .partial-note');
  await until(()=>!el('[data-action=refresh]').disabled);
  assert.match(el('#status').textContent,/^更新于 /);
  assert(!el('#status').classList.contains('outdated'));
  assert.equal(details.open,false);
  assert.match(details.querySelector('summary').textContent,/部分搜索结果/);
  assert.match(details.textContent,/已获取 10 条/);
  assert.match(details.textContent,/Token 只提高请求配额/);
  assert.equal(all('#watch-rows .entry').length,10);
  assert(el('#watch-rows').firstElementChild.classList.contains('entry'));
  assert.equal(el('#watch-rows').lastElementChild,details);
  details.open=true;
  details.dispatchEvent(new win.Event('toggle'));
  click('choose','forks','.watch ');
  await until(()=>!el('[data-action=refresh]').disabled);
  assert(el('#watch-rows .partial-note').open);
  assert.equal(win.demo.calls.filter(c=>c.keyword.includes(' OR ')).length,2);
});
test('refresh status still reports failed or stale updates with usable rows',async t=>{
  for (const [warning,stale] of [['rate',false],['timeout',true],['storage',false],['partial',true]]) {
    await t.test(warning+(stale?' with stale cache':''),async t=>{
      const {el,all}=await app(t,w=>{
        const send=w.chrome.runtime.sendMessage;
        w.chrome.runtime.sendMessage=async m=>{
          const r=await send(m);
          if (m.type==='query' && m.input.keyword.includes(' OR ')) Object.assign(r.value,{warning,stale});
          return r;
        };
      });
      await until(()=>!el('[data-action=refresh]').disabled);
      assert.equal(all('#watch-rows .entry').length,10);
      assert.equal(el('#status').textContent,'部分数据未更新');
      assert(el('#status').classList.contains('outdated'));
      assert.equal(all('#watch-rows .warning').length,1);
    });
  }
});
test('release metadata checks on opening and manually, without installing code or exposing a token',async t=>{
  const checks=[];
  const {click,el,win}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      if(m.type!=='release') return send(m);
      checks.push(m);
      return {ok:true,value:{status:'ok',current:'1.0.0',latest:m.force?'1.1.0':'1.0.0',
        available:!!m.force,url:'https://github.com/librajz/devdeck-extension/releases/tag/v1.1.0'}};
    };
  });
  assert.equal(checks.length,1);
  click('settings');
  await until(()=>el('#release-info').textContent.includes('当前发布') && !el('[data-action=check-release]').disabled);
  click('pref-tab','3');
  assert.match(el('#release-info').textContent,/DevDeck 1.0.0/);
  click('check-release');
  await until(()=>el('#release-info').textContent.includes('新版本 1.1.0'));
  assert(el('#bar [data-action=settings]').classList.contains('has-update'));
  assert.match(el('#bar [data-action=settings]').getAttribute('aria-label'),/有新版本/);
  assert(checks.at(-1).force);
  const link=el('#release-info a');
  assert.equal(new URL(link.href).origin,'https://github.com');
  assert.equal(link.target,'_blank');assert.match(link.rel,/noopener/);
  assert(!win.document.querySelector('[data-action=install-update]'));
});
test('token guide expands inside settings and saving never renders the stored token',async t=>{
  const {win,el,click,submit,all,data,keys,input}=await app(t);
  click('settings');click('pref-tab','2');
  assert(el('#token-help').hidden);
  click('token-help');
  assert(!el('#token-help').hidden);
  assert.equal(el('[data-action=token-help]').getAttribute('aria-expanded'),'true');
  const link=el('#token-help a');
  assert.equal(new URL(link.href).origin,'https://github.com');
  assert.equal(link.target,'_blank');
  assert.match(link.rel,/noopener/);
  assert.match(el('#token-help').textContent,/Public repositories/);
  assert.equal(all('#token-help ol li').length,4);
  assert.equal(el('#github-token').type,'password');
  input('#github-token','local-test-token');
  await submit();
  assert.equal(data[keys.settings].githubToken,'local-test-token');
  click('settings');click('pref-tab','2');
  assert(!el('dialog').innerHTML.includes('local-test-token'));
  assert.equal(el('#github-token').value,'');
  click('token-help');click('token-help');
  assert(el('#token-help').hidden);
});
test('filtered cache cannot supply an increment board and the page discloses its candidate coverage',async t=>{
  const {win,click,el,all}=await app(t,w=>{
    const spec=w.GP.watchQueries(['AI','agent','rag','llm'],{pageSize:10})[0];
    w.demo.data[spec.key]={ts:Date.now(),source:'search',items:[{fullName:'wrong/high',stars:500000,forks:10000}],
      searchComplete:true,candidateFloor:100000};
  });
  assert.equal(win.demo.calls.filter(c=>c.keyword.includes(' OR ')).length,1);
  assert.equal(all('[data-name="wrong/high"]').length,0);
  assert.match(el('.method-link').textContent,/候选增量/);
  click('method');
  assert.match(el('dialog').textContent,/候选外/);
});
test('search rate limits stop remaining groups without falling back to individual keywords',async t=>{
  const {win,all,el}=await app(t,w=>{
    w.demo.data[w.GP.keys.watch]=Array.from({length:12},(_,i)=>'topic:t'+i);
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      if (m.type==='query' && m.input.keyword) {
        w.demo.calls.push(m.input);
        return {ok:false,code:'rate',until:Date.now()+60000};
      }
      return send(m);
    };
  });
  assert(win.demo.calls.filter(c=>c.keyword).length<=3);
  assert.equal(all('#watch-rows .entry').length,0);
  assert.match(el('#watch-rows').textContent,/请求受限/);
});
test('growth, all-time totals and hot switchback are consistent in boards, cards and details',async t=>{
  const {el,all,click,win,data,keys}=await app(t);
  assert.equal(all('.entry .delta').length,80);
  assert.equal(el('.card-1 strong').textContent,'+4.1k');
  click('detail','','#top-rows ');
  assert.equal(el('dialog .totals .delta').textContent,'+847');
  click('close','','dialog ');
  click('choose','all','.period-bar ');
  await until(()=>all('#top-rows .entry').length===10);
  assert.equal(el('#top-rows .repo').textContent,'facebook/react');
  assert.equal(el('.card-1 .caption').textContent,'Star 总数');
  assert.equal(all('.entry .delta').length,0);
  assert.equal(data[keys.view].overviewPeriod,'all');
  const calls=win.demo.calls.length;
  click('choose','daily','.period-bar ');
  assert.equal(all('.entry .delta').length,80);
  assert.equal(all('.skeleton').length,0);
  assert.equal(win.demo.calls.length,calls);
  click('method');
  assert.match(el('dialog').textContent,/周一/);
  click('close','','dialog ');
  click('choose','forks','.listing ');
  await until(()=>all('#list-rows .entry').length===20);
  assert.equal(el('#list-rows .forks .delta').textContent,'+91');
  click('page','3');
  assert.equal(el('#list-rows .negative').textContent,'-3');
});
test('preferences support keyboard, cancel, draft reset, switches and persistent ranking options',async t=>{
  const {el,all,click,win,data,keys,submit,input}=await app(t);
  click('settings');
  el('input[name=theme][value=dark]').click();
  click('close','','dialog ');
  assert.equal(el('html').dataset.theme,'light');
  click('settings');
  click('defaults');
  assert(el('dialog').open);
  assert(!data[keys.settings]);
  assert.equal(all('dialog [name=showTotals],dialog [name=showDescriptions],dialog [name=defaultCategory],dialog [name=defaultLanguage]').length,0);
  el('input[name=density][value=roomy]').click();
  el('[role=tab]').dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  assert(!el('#pref-1').hidden);
  input('#editor [name=topCount]','5');
  input('#editor [name=watchCount]','5');
  el('input[name=strictGrowth]').click();
  el('input[name=defaultPeriod][value=monthly]').click();
  click('pref-tab','2');
  el('input[name=autoRefresh]').click();
  assert(el('.refreshMinutesUnit [role=combobox]').disabled);
  el('input[name=backgroundEnabled]').click();
  await submit();
  await until(()=>all('#top-rows .entry').length===5);
  assert.equal(all('.mini .count small').length,20);
  assert.equal(all('.mini .delta').length,20);
  assert.equal(data[keys.view].density,'roomy');
  assert.equal(data[keys.view].overviewPeriod,'monthly');
  assert.equal(data[keys.settings].autoRefresh,false);
  assert.equal(data[keys.settings].backgroundEnabled,false);
  assert.equal(data[keys.settings].strictGrowth,true);
  assert.equal(data[keys.settings].refreshMinutes,10);
  click('settings');
  click('pref-tab','2');
  click('clear');
  await wait(20);
  assert.match(el('#validation').textContent,/已清除/);
  click('snapshot');
  await wait(30);
  assert.match(el('#validation').textContent,/快照/);
});

test('visible auto refresh respects TTL, refresh button bypasses it and cache updates from another tab are projected',async t=>{
  let refresh,changed;
  const {el,win,click,keys}=await app(t,w=>{
    w.setInterval=(fn,ms)=>{if(ms===600000) refresh=fn;return 1;};
    w.chrome.storage.onChanged={addListener:fn=>{changed=fn;}};
  });
  assert.equal(typeof refresh,'function');
  const calls=win.demo.calls.length;
  refresh();
  assert.equal(win.demo.calls.length,calls);
  const name='deepseek-ai/DeepSeek-R1';
  const sample=[192015,54002,191158,53932,Date.now()+1];
  const live={date:win.GP.day(Date.now()),rows:{[name]:sample}};
  changed({[keys.live]:{newValue:live}},'local');
  await until(()=>el('#top-rows .forks .delta').textContent==='+70');
  assert.equal(el('#top-rows .stars .delta').textContent,'+847');
  assert.equal(el('#list-rows .forks .delta').textContent,'+70');
  click('refresh');
  await until(()=>win.demo.calls.length===calls+3);
  assert.equal(el('#list-rows .stars .delta').textContent,'+847');
});
test('missing baseline shows pending label and keeps the cumulative value without a rank',async t=>{
  const {el}=await app(t,w=>{
    const key=w.GP.plan({}).key;
    w.demo.data[key]={ts:Date.now(),items:[{fullName:'a/b',stars:999,forks:20,growth:{daily:{stars:null,forks:null}}}]};
  });
  assert.equal(el('#list-rows .rank').textContent,'—');
  assert.equal(el('#list-rows .delta').textContent,'—');
  assert.equal(el('#list-rows .stars small').textContent,'999');
  assert.match(el('.basis').textContent,/等待/);
});

test('automatic verification shares checks, labels mixed metrics and skips all-time queries',async t=>{
  const {win,click,el,all}=await app(t);
  assert.equal(win.demo.checks.length,2);
  assert.equal(all('.source-switch').length,0);
  assert.equal(el('#top-rows .stars .delta').dataset.source,'github');
  assert.equal(el('#list-rows .forks .delta').dataset.source,'snapshot');
  assert.equal(el('#list-rows .entry:nth-child(2) .forks .delta').textContent,'+40');
  assert.equal(all('#list-rows .entry').length,20);
  assert.match(el('.basis').textContent,/GitHub 新增 1.*快照净增 9/);
  assert.equal(el('.card-1 .caption').textContent,'Star 增量');
  click('detail','','#top-rows ');
  assert.match(el('dialog .totals').textContent,/GitHub 新增.*快照净增/);
  click('close','','dialog ');
  click('choose','all','.period ');
  await until(()=>all('#top-rows .entry').length===10);
  click('choose','daily','.period ');
  assert.equal(el('#top-rows .delta').textContent,'+847');
  assert.equal(win.demo.checks.length,2);
});

test('a delayed or failed check leaves the base list usable and removes a failed forced count',async t=>{
  let release;
  const {click,el,all,win}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    const pending=new Promise(resolve=>{release=resolve;});
    w.chrome.runtime.sendMessage=m=>m.type==='additions'?pending:send(m);
  });
  await until(()=>!el('[data-action=refresh]').disabled && all('#watch-rows .entry').length===10);
  assert.equal(el('#top-rows .delta').textContent,'+842');
  assert.match(el('.basis').textContent,/正在核对/);
  assert.equal(el('[data-action=refresh]').disabled,false);
  click('detail','','#top-rows ');
  assert.equal(el('dialog .totals .delta').textContent,'+842');
  release({ok:true,value:{ts:Date.now(),items:[{fullName:'deepseek-ai/DeepSeek-R1',counts:{stars:0,forks:99}}]}});
  await until(()=>el('#top-rows .repo').textContent==='microsoft/markitdown');
  assert.equal(el('dialog .totals .delta').textContent,'0');
  assert.equal(el('dialog .totals .delta').dataset.source,'github');
  click('close','','dialog ');
  assert.equal(el('#top-rows .entry:last-child .stars .delta').textContent,'0');
  const send=win.chrome.runtime.sendMessage;
  win.chrome.runtime.sendMessage=m=>m.type==='additions'?Promise.resolve({ok:false,code:'timeout'}):send(m);
  click('refresh');
  await until(()=>el('#top-rows .stars .delta').textContent==='+842');
  assert.equal(el('#list-rows .forks .delta').textContent,'+68');
  assert.equal(all('.warning').length,0);
  assert.equal(all('#list-rows .entry').length,20);
});
test('settings and filters expose consistent framework comboboxes and long schedules',async t=>{
  const {el,all,keys,data,click,submit}=await app(t);
  click('settings');
  assert.equal(all('.picker [role=combobox]').length,2);
  assert.equal(all('dialog select:not([aria-hidden=true])').length,0);
  el('input[name=refreshMinutes]').value='37';
  el('input[name=snapshotMinutes]').value='1.5';
  await submit();
  assert.equal(data[keys.settings].refreshMinutes,37);
  assert.equal(data[keys.settings].snapshotMinutes,90);
  click('settings');
  assert.equal(el('input[name=snapshotMinutes]').value,'1.5');
  assert.equal(el('input[name=snapshotMinutesUnit]').value,'60');
  click('close');
  click('filter','list');
  assert.equal(all('dialog [role=combobox]').length,2);
});

test('midnight with auto refresh disabled invalidates earlier counts without sending queries',async t=>{
  let rollover;
  const {win,el}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={autoRefresh:false};
    const real=w.setTimeout.bind(w);
    w.setTimeout=(fn,ms,...args)=>{
      if (ms>60000) {rollover=fn;return 12345;}
      return real(fn,ms,...args);
    };
  });
  const calls=win.demo.calls.length;
  const tomorrow=win.Date.now()+86400000;
  win.Date.now=()=>tomorrow;
  rollover();
  assert.equal(el('#top-rows .delta').textContent,'—');
  assert.equal(win.demo.calls.length,calls);
});

test('bad schedule returns to Data and blocks saving even from another tab',async t=>{
  const {el,data,keys,click,submit,input}=await app(t);
  click('settings');
  click('pref-tab','2');
  input('input[name=refreshMinutes]','0');
  click('pref-tab','0');
  await submit();
  assert(!el('#pref-2').hidden);
  assert.equal(el('input[name=refreshMinutes]').getAttribute('aria-invalid'),'true');
  assert.match(el('#validation').textContent,/整分钟/);
  assert(!data[keys.settings]);
  input('input[name=refreshMinutes]','18');
  input('input[name=snapshotMinutes]','1.33');
  await submit();
  assert(!data[keys.settings]);
  input('input[name=snapshotMinutes]','2.25');
  await submit();
  assert.equal(data[keys.settings].snapshotMinutes,135);
  assert.equal(data[keys.settings].refreshMinutes,18);
});

test('a saved 3.5.0 events preference opens the original rankings with totals and trends',async t=>{
  const {win,el,all,click}=await app(t,w=>{
    w.demo.data[w.GP.keys.view]={source:'events',overviewPeriod:'daily'};
    w.demo.data['gitpulse.events.v1.'+w.GP.day(Date.now())+':0']={events:true};
  });
  assert.equal(all('[data-action=mode]').length,0);
  assert.match(el('.method-link').textContent,/候选增量/);
  assert.equal(el('#top-rows .stars .delta').textContent,'+847');
  assert.equal(el('#top-rows .stars small').textContent,'192k');
  assert.equal(el('#list-rows .language').textContent,'Python');
  assert.equal(all('#list-rows .curve .spark').length,20);
  assert.equal(all('#list-rows .badge').length,20);
  assert(!win.demo.calls.some(c=>c.events));
  click('choose','forks','.top ');
  await until(()=>el('#top-rows').querySelector('.forks .delta')?.textContent==='+91');
  assert.equal(el('#top-rows .forks small').textContent,'74k');
  assert.equal(el('#list-rows .stars .delta').textContent,'+847');
});

test('auto verification covers apps and per-page limits never truncate the candidate list',async t=>{
  const {click,el,all,win}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={rankingSize:5};
  });
  assert.equal(all('#list-rows .entry').length,20);
  assert.equal(all('#top-rows .entry').length,5);
  assert.equal(el('#list-rows .entry:nth-child(7) .forks .delta').dataset.source,'snapshot');
  click('nav','apps');
  await until(()=>all('#apps-rows .entry').length===10);
  assert.equal(el('#apps-rows .stars .delta').dataset.source,'github');
  click('choose','monthly','.period-bar ');
  await until(()=>win.demo.checks.some(c=>c.category==='android' && c.period==='monthly'));
  await until(()=>el('#apps-rows .stars .delta').dataset.source==='snapshot');
});

test('overview pages are local, ranked continuously, filter across all 50, and reset with the date',async t=>{
  const {el,all,click,input,win,keys,data,submit}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={pageSize:30};
  });
  const calls=win.demo.calls.length,checks=win.demo.checks.length;
  assert.equal(win.demo.calls.filter(c=>c.pageSize===50 && !c.keyword).length,2);
  assert.match(el('.footnote').textContent,/Trending \+ Search/);
  assert.match(el('.pagination').textContent,/1–20 .*50/);
  assert(el('.pagination .prev').disabled);
  const names=()=>all('#list-rows .entry').map(e=>e.dataset.name);
  const first=names();
  click('page','2');
  const second=names();
  assert.equal(el('#list-rows .rank').textContent,'21');
  click('page','3');
  const third=names();
  assert.equal(el('#list-rows .rank').textContent,'41');
  assert(el('.pagination .next').disabled);
  assert.deepEqual([first.length,second.length,third.length],[20,20,10]);
  assert.equal(new Set([...first,...second,...third]).size,50);
  input('#q','repository-39');
  assert.equal(names().length,1);
  assert.equal(el('#list-rows .rank').textContent,'1');
  input('#q','');
  assert.deepEqual(names(),first);
  assert.equal(win.demo.calls.length,calls);
  assert.equal(win.demo.checks.length,checks);
  click('page','3');
  click('choose','weekly','.period ');
  assert.equal(el('.pagination [aria-current]').dataset.value,'1');
  await until(()=>!el('[data-action=refresh]').disabled);
  click('settings');
  input('input[name=overviewSize]','30');
  await submit();
  assert.equal(data[keys.settings].overviewSize,30);
  assert.equal(names().length,30);
  click('page','2');
  assert.equal(names().length,20);
  click('choose','forks','.listing ');
  await until(()=>names().length===30);
  assert.equal(el('.pagination [aria-current]').dataset.value,'1');
});
test('numeric page sizes validate limits, jump locally and apply to the apps request',async t=>{
  const {win,el,all,click,input,submit,keys,data}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={showDescriptions:false,showTotals:false};
  });
  assert(el('#list-rows .repo small'));
  assert(el('#top-rows .count small'));
  click('settings');click('pref-tab','1');
  assert.equal(all('#pref-1 input[type=number]').length,4);
  input('[name=overviewSize]','51');await submit();
  assert.match(el('#validation').textContent,/50/);
  input('[name=overviewSize]','7');input('[name=pageSize]','1.5');await submit();
  assert.match(el('#validation').textContent,/100/);
  input('[name=pageSize]','73');await submit();
  assert.equal(data[keys.settings].pageSize,73);
  assert.equal(all('#list-rows .entry').length,7);
  input('#list-rows .page-number','8');
  el('#list-rows .page-number').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  assert.equal(el('#list-rows .rank').textContent,'50');
  assert.equal(all('#list-rows .entry').length,1);
  click('nav','apps');
  await until(()=>win.demo.calls.some(c=>c.category==='android' && c.pageSize===73));
});
test('late Search fills the list without blocking Trending or replacing verified additions',async t=>{
  let release;
  const {el,all}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    const gate=new Promise(resolve=>{release=resolve;});
    w.chrome.runtime.sendMessage=async m=>{
      if (m.type==='query' && m.input.period==='all') await gate;
      return send(m);
    };
  });
  assert.equal(all('#list-rows .entry').length,10);
  assert.equal(el('#list-rows .stars .delta').textContent,'+847');
  release();
  await until(()=>all('#list-rows .entry').length===20);
  assert.equal(el('#list-rows .stars .delta').textContent,'+847');
  assert.equal(all('#top-rows .entry').length,10);
});
test('Search errors keep the original Trending rows with the actual count',async t=>{
  const {el,all}=await app(t,w=>{
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=m=>m.type==='query' && m.input.period==='all'?Promise.resolve({ok:false,code:'rate'}):send(m);
  });
  assert.equal(all('#list-rows .entry').length,10);
  assert.match(el('.pagination').textContent,/共 10 条/);
  assert.equal(all('.pagination button').length,0);
});

test('per-board custom fetch counts and pagination never change the overview list or each other',async t=>{
  const {el,all,win,click,input,keys,data,submit}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={topCount:23,watchCount:17};
    w.demo.data[w.GP.keys.view]={nav:'keywords'};
  });
  assert.equal(all('[data-action=nav][data-value=keywords],#bar .drawer,.top [data-action=source]').length,0);
  assert.equal(all('#sidebar .nav-bottom .drawer').length,1);
  assert.equal(all('#sidebar [data-action=utility]').length,6);
  await until(()=>all('.board .pagination').length===2);
  assert(win.demo.calls.some(c=>c.keyword==='agent OR AI OR llm OR rag' && c.pageSize===17));
  assert.match(el('.top .pagination').textContent,/23 条/);
  assert.match(el('.watch .pagination').textContent,/17 条/);
  const n=win.demo.calls.length;
  click('board-page','2','.top ');
  click('board-page','3','.top ');
  assert.equal(el('#top-rows .rank').textContent,'21');
  assert.equal(all('#top-rows .entry').length,3);
  assert.equal(el('#watch-rows .rank').textContent,'1');
  click('board-page','2','.watch ');
  assert.equal(all('#watch-rows .entry').length,7);
  assert.equal(el('#watch-rows .rank').textContent,'11');
  assert.equal(el('#list-rows .rank').textContent,'1');
  assert.equal(win.demo.calls.length,n);
  input('#q','deepseek');
  input('#q','');
  assert.equal(el('#top-rows .rank').textContent,'1');
  assert.equal(all('[data-action=board-size]').length,0);
  click('settings');click('pref-tab','1');
  input('#editor [name=topCount]','0');
  await submit();
  assert.match(el('#validation').textContent,/1000/);
  input('#editor [name=topCount]','7');
  await submit();
  await until(()=>all('#top-rows .entry').length===7);
  assert.equal(data[keys.settings].topCount,7);
  assert.equal(data[keys.settings].watchCount,17);
  assert.equal(all('.top .pagination').length,0);
});
test('boards load multiple Search pages and preserve available candidates after a page error',async t=>{
  const {el,all,win}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={topCount:127,watchCount:122};
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=m=>m.type==='query' && m.input.page===2 && m.input.keyword?
      Promise.resolve({ok:false,code:'timeout'}):send(m);
  });
  await until(()=>all('.watch .warning').length===1 && el('.top .pagination').textContent.includes('127 条'));
  assert.equal(all('#watch-rows .entry').length,10);
  assert.match(el('.watch .pagination').textContent,/100 条/);
  assert.equal(win.demo.calls.filter(c=>!c.keyword && c.period==='all' && c.page===1).length,1);
  assert.equal(win.demo.calls.filter(c=>!c.keyword && c.period==='all' && c.page===2).length,1);
  assert.equal(all('#list-rows .entry').length,20);
});
test('deleting a selected keyword returns to all and deleting the last leaves a usable plus',async t=>{
  const {el,click,all}=await app(t,w=>{w.demo.data[w.GP.keys.watch]=['AI','agent'];});
  click('word','AI');click('edit-word');click('delete-word','AI');
  await until(()=>all('.chips .word').length===1);
  assert.equal(el('.chips .selected').textContent,'全部');
  click('delete-word','agent');
  await until(()=>all('#watch-rows .empty').length===1);
  assert.equal(el('dialog').open,false);
  assert.equal(all('#watch-rows .entry').length,0);
  assert.match(el('#watch-rows').textContent,/还没有/);
  click('new-word');
  assert(el('#word-input'));
});
test('manual IP lookup stays local for private IPs, escapes results and keeps drafts across tools',async t=>{
  const calls=[];
  const {win,click,el,all,input}=await app(t,w=>{
    w.GPNetwork.exitIP=async()=>null;
    w.fetch=async url=>{
      calls.push(url);
      return Response.json({success:true,ip:'8.8.8.8',city:'<img onerror=alert(1)>',connection:{isp:'Example'}});
    };
  });
  click('utility','ip');
  assert(el('dialog.toolbox').open);
  assert.equal(all('iframe').length,0);
  input('.tool-input','192.168.1.1');
  assert(el('[data-op=lookup]').disabled);
  assert.match(el('.tool-output').textContent,/内网/);
  input('.tool-input','bad');
  assert.match(el('#validation').textContent,/IPv4/);
  input('.tool-input','8.8.8.8');
  assert.equal(calls.length,0);
  el('[data-op=lookup]').click();
  await until(()=>el('.tool-output').textContent.includes('Example'));
  assert.deepEqual(calls,['https://ipwho.is/8.8.8.8?lang=zh-CN']);
  assert.equal(all('dialog img').length,0);
  el('[data-op=time]').click();
  input('.tool-input','0');
  assert.match(el('.tool-output').textContent,/1970-01-01T00:00:00.000Z/);
  input('.tool-input','123');
  el('[data-name=stampUnit]').dispatchEvent(new win.CustomEvent('pick',{detail:{name:'stampUnit',value:'ms'},bubbles:true}));
  assert.match(el('.tool-output').textContent,/00:00:00.123Z/);
  input('#datetime','2023-02-29');
  assert.equal(all('.tool-output code').length,0);
  el('[data-op=now]').click();
  assert.equal(all('.tool-output code').length,5);
  let copied;
  Object.defineProperty(win.navigator,'clipboard',{value:{writeText:async v=>{copied=v;}}});
  el('[data-op=copy]').click();
  assert.equal(copied,el('.tool-output code').textContent);
  el('[data-op=ip]').click();
  assert.equal(el('.tool-input').value,'8.8.8.8');
  el('[data-op=qr]').click();
  assert(el('[data-op=download]').disabled);
  el('[data-op=reset]').click();
  assert.equal(calls.length,1);
  click('close','','dialog ');
  assert(!el('dialog').open);
});

test('a thousand-candidate board stops after ten upstream pages and jumps to rank 991 offline',async t=>{
  const {win,el,all,input}=await app(t,w=>{
    w.demo.data[w.GP.keys.settings]={watchCount:1000};
  });
  await until(()=>all('.watch .page-number').some(e=>e.dataset.pages==='100'));
  const calls=win.demo.calls.filter(c=>c.keyword==='agent OR AI OR llm OR rag');
  assert.equal(calls.length,10);
  assert(calls.every((c,i)=>c.pageSize===100 && c.page===i+1));
  const selector='.watch .page-number';
  for (const n of ['0','101','100']) {
    input(selector,n);
    el(selector).dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    assert.equal(el(selector).value,n==='100'?'100':'1');
  }
  assert.equal(el('#watch-rows .rank').textContent,'991');
  assert.equal(win.demo.calls.filter(c=>c.keyword==='agent OR AI OR llm OR rag').length,10);
});

test('IP tool separates UDP and HTTPS, makes no permission requests and saves no IP values',async t=>{
  const calls=[],copied=[];
  let local='8.8.8.8',proxy='1.1.1.1';
  const {click,el,input,all,data}=await app(t,w=>{
    w.navigator.clipboard={writeText:async v=>copied.push(v)};
    w.GPNetwork.stun=async()=>local?w.GPTools.address(local):null;
    w.fetch=async url=>{
      calls.push(url);
      if (url.startsWith('https://ipwho.is/')) return Response.json({success:true,ip:local,city:'南京',connection:{isp:'宽带'}});
      if (!proxy) throw Error('offline');
      return Response.json({ip:proxy,asn:64512,fraudScore:12,isResidential:true,isBroadcast:false,
        countryCode:'CN',city:'杭州',asOrganization:'<img onerror=alert(1)>'});
    };
  });
  const op=name=>el('[data-op="'+name+'"]').click();
  assert.equal(calls.length,0);
  click('utility','ip');
  await until(()=>el('.ip-actions span').textContent==='出口不同');
  assert.equal(all('iframe,.ip-panel img').length,0);
  assert.equal(el('.ip-card.local strong').textContent,local);
  assert.equal(el('.ip-card.proxy strong').textContent,proxy);
  assert.equal(el('[data-op=pick-local]').getAttribute('aria-pressed'),'true');
  await until(()=>el('.tool-output').textContent.includes('南京'));
  assert.doesNotMatch(el('.tool-output').textContent,/杭州|12 \/ 88/);
  op('pick-proxy');
  assert.match(el('.tool-output').textContent,/12 \/ 88/);
  assert.match(el('.tool-output').textContent,/中国 · 杭州/);
  assert.doesNotMatch(el('.tool-output').textContent,/南京/);
  op('pick-local');
  assert.match(el('.tool-output').textContent,/宽带/);
  op('copy-local');op('copy-proxy');
  assert.deepEqual(copied,[local,proxy]);
  assert.deepEqual(calls,['https://my.ippure.com/v1/info','https://ipwho.is/8.8.8.8?lang=zh-CN']);
  assert(!JSON.stringify(data).includes(local) && !JSON.stringify(data).includes(proxy));
  local=proxy;op('self');
  await until(()=>el('.ip-actions span').textContent==='出口相同');
  local='2606:4700:4700::1111';op('self');
  await until(()=>el('.ip-actions span').textContent==='地址族不同');
  local=null;op('self');
  await until(()=>el('.local strong').textContent==='未检测到');
  assert.equal(el('.proxy strong').textContent,proxy);
  assert(el('[data-op=copy-local]').disabled);
  assert(el('.ip-info').hidden);
  proxy=null;local='8.8.8.8';op('self');
  await until(()=>el('.proxy strong').textContent==='未检测到');
  assert.equal(el('.local strong').textContent,local);
  assert.match(el('.tool-output').textContent,/8\.8\.8\.8/);
  local=null;op('self');
  await until(()=>el('.ip-actions span').textContent==='检测失败');
  input('.tool-input','');
  assert.equal(el('#validation').textContent,'');
  input('.tool-input','fc00::1');
  op('time');op('ip');
  assert.equal(el('.tool-input').value,'fc00::1');
  assert.equal(el('[data-op=pick-local]').getAttribute('aria-pressed'),'true');
});
test('late geolocation cannot replace the selected proxy or label a mismatched IP',async t=>{
  const pending=[];
  const {el,click}=await app(t,w=>{
    w.GPNetwork.stun=async()=>w.GPTools.address('8.8.8.8');
    w.GPNetwork.exitIP=async()=>({ip:'1.1.1.1',version:4,location:'Proxy city'});
    w.fetch=(url,opts)=>new Promise(resolve=>pending.push({resolve,signal:opts.signal}));
  });
  click('utility','ip');
  await until(()=>pending.length===1);
  el('[data-op=pick-proxy]').click();
  pending[0].resolve(Response.json({success:true,ip:'9.9.9.9',city:'Wrong city'}));
  await wait(20);
  assert.match(el('.tool-output').textContent,/Proxy city/);
  el('[data-op=pick-local]').click();
  assert.match(el('.tool-output').textContent,/暂无数据/);
  assert.doesNotMatch(el('.tool-output').textContent,/city/);
  el('[data-op=self]').click();
  await until(()=>pending.length===2);
  el('[data-op=json]').click();
  assert(pending[1].signal.aborted);
});
test('closing IP or editing a manual lookup cancels work and ignores late answers',async t=>{
  const pending=[];
  const {click,el,input}=await app(t,w=>{
    w.GPNetwork.stun=async()=>null;
    w.fetch=(url,opts)=>new Promise(resolve=>pending.push({resolve,signal:opts.signal,url}));
  });
  const op=id=>el('[data-op="'+id+'"]').click();
  click('utility','ip');
  input('.tool-input','1.1.1.1');op('lookup');
  input('.tool-input','10.1.1.1');
  assert(pending[1].signal.aborted);
  op('time');
  assert(pending[0].signal.aborted);
  op('ip');
  pending[0].resolve(Response.json({ip:'8.8.8.8',country:'stale'}));
  pending[1].resolve(Response.json({success:true,ip:'1.1.1.1',city:'stale'}));
  pending[2].resolve(Response.json({ip:'1.1.1.1'}));
  await until(()=>el('.proxy strong').textContent==='1.1.1.1');
  assert.doesNotMatch(el('.ip-panel').textContent,/stale/);
  assert.equal(el('.tool-input').value,'10.1.1.1');
  assert.equal(el('[data-op=pick-local]').getAttribute('aria-pressed'),'true');
  assert(el('.ip-info').hidden);
});
test('live clock, independent zones, paused clock, batch errors and TXT output',async t=>{
  const {win,el,click,input}=await app(t);
  click('utility','time');
  const op=name=>el('[data-op="'+name+'"]').click();
  const pick=(name,value)=>el('[data-name="'+name+'"]').dispatchEvent(new win.CustomEvent('pick',{detail:{name,value},bubbles:true}));
  op('pause');
  const fixed=el('.clock-line strong').textContent;
  op('switch-unit');
  assert.equal(el('.clock-line strong').textContent.slice(0,10),fixed);
  op('pause');
  pick('stampZone','UTC');
  input('#timestamp','0');
  op('forward');
  assert.equal(el('#date-result').value,'1970-01-01 00:00:00');
  pick('dateZone','Asia/Shanghai');
  input('#datetime','1970-01-01 08:00:00.001');
  pick('dateUnit','ms');
  op('reverse');
  assert.equal(el('#stamp-result').value,'1');
  op('batch');
  pick('batchZone','UTC');
  input('#batch-input','0\nnope\n-1');
  op('run-batch');
  assert.match(el('#batch-result').value,/1970-01-01 00:00:00\n#2 .+\n1969-12-31 23:59:59/);
  op('clear');op('run-batch');
  assert.match(el('#validation').textContent,/1000/);
  pick('direction','date');
  op('sample');
  assert.match(el('#batch-result').value,/^0\n\d+\n\d+$/);
  let name;
  win.URL.createObjectURL=()=>'blob:local';
  win.HTMLAnchorElement.prototype.click=function(){name=this.download;};
  op('export');
  assert.equal(name,'DevDeck-Time.txt');
  op('single');
  assert.equal(el('#timestamp').value,'0');
});
test('a tool initialization failure can be retried without losing other drafts',async t=>{
  const {win,el,click,input}=await app(t);
  const real=win.GPTimePanel;
  click('utility','json');
  input('.source','{"ok":true}');
  win.GPTimePanel=()=>{throw new Error('mock failure');};
  el('[data-op=time]').click();
  assert.match(el('.tool-body>button').textContent,/重试/);
  win.GPTimePanel=real;
  el('.tool-body>button').click();
  assert(el('.time-panel .clock-line'));
  el('[data-op=json]').click();
  assert.equal(el('.source').value,'{"ok":true}');
});
test('lazy codec tools share both loads and ignore a completion after close',async t=>{
  const {win,el,click,all}=await app(t);
  const {GPCodec,GPCodecPanel}=win;
  win.GPCodec=win.GPCodecPanel=undefined;
  click('utility','json');
  el('[data-op=base64]').click();
  assert.equal(all('script:not([defer])').length,2);
  const dialog=el('dialog');
  dialog.close();
  dialog.dispatchEvent(new win.Event('close'));
  win.GPCodec=GPCodec;win.GPCodecPanel=GPCodecPanel;
  for(const script of all('script:not([defer])')) script.onload();
  await wait(10);
  assert.equal(all('.json-panel,.base64-panel,script:not([defer])').length,0);
  click('utility','base64');
  assert(el('.base64-panel .source'));
});
test('bundled controls load once and late QR loads do not replace another tool',async t=>{
  const {win,el,click,all}=await app(t);
  const {GPPicker,GPQR}=win;
  win.GPPicker=win.GPQR=undefined;
  const op=id=>el('[data-op="'+id+'"]').click();
  click('utility','json');
  assert.equal(all('script:not([defer])').length,0);
  op('qr');op('time');
  const script=file=>el('script[src$="/'+file+'.js"]');
  assert.equal(all('script:not([defer])').length,2);
  win.GPPicker=GPPicker;
  script('controls').onload();
  await until(()=>all('.time-panel').length);
  script('qr-code').onerror();
  await wait(5);
  assert.equal(all('.time-panel').length,1);
  op('qr');
  script('qr-code').onerror();
  await until(()=>all('.tool-body>button').length);
  el('.tool-body>button').click();
  win.GPQR=GPQR;
  script('qr-code').onload();
  await until(()=>all('.qr-panel').length);
  assert.equal(all('script:not([defer])').length,0);
});
test('QR drafts, Wi-Fi privacy, validation, local exports and batch generation',async t=>{
  let copied;
  const files=[];
  const {win,el,click,input}=await app(t,w=>{
    w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},drawImage(){}});
    w.HTMLCanvasElement.prototype.toBlob=cb=>cb(new Blob(['png']));
    w.URL.createObjectURL=()=>'blob:local';
    w.HTMLAnchorElement.prototype.click=function(){files.push(this.download);};
    Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async v=>{copied=v;}}});
  });
  click('utility','qr');
  const op=name=>el('[data-op="'+name+'"]').click();
  input('.tool-input','DevDeck');
  op('type-wifi');
  input('[data-key=ssid]','X;Y');
  assert(el('[data-op=download]').disabled);
  input('[data-key=pass]','example');
  op('reveal');
  assert.equal(el('[data-key=pass]').type,'text');
  op('copy-text');
  assert.match(copied,/T:WPA;S:X\\;Y;P:example;;/);
  el('[data-name=security]').dispatchEvent(new win.CustomEvent('pick',{detail:{name:'security',value:'nopass'},bubbles:true}));
  assert(el('.wifi-pass').hidden);
  op('type-text');
  assert.equal(el('.tool-input').value,'DevDeck');
  op('vector');op('download');
  await until(()=>files.length===2);
  assert.deepEqual(files,['DevDeck-QR.svg','DevDeck-QR.png']);
  input('[data-color=ink]','#ffffff');
  assert(el('[data-op=download]').disabled);
  input('[data-color=ink]','#000000');
  op('type-batch');
  input('.tool-input','x\n'.repeat(101));
  assert.match(el('#validation').textContent,/100/);
  input('.tool-input','Hello\nDevDeck');
  op('download');
  await until(()=>files.length===3);
  assert.equal(files[2],'DevDeck-QR.zip');
});

test('JSON tools validate, expose a searchable tree, preserve duplicates and copy a pointer',async t=>{
  const {win,click,el,input}=await app(t);
  let copied;
  Object.defineProperty(win.navigator,'clipboard',{value:{writeText:async value=>{copied=value;}}});
  click('utility','json');
  const op=name=>el('[data-op="'+name+'"]').click();
  assert.equal(win.document.querySelectorAll('[data-op=example],[data-op=space2],[data-op=space4],[data-op=use]').length,0);
  input('.source','{"project":"DevDeck","list":[1,2]}');
  assert.match(el('.target').value,/\n  "project"/);
  op('minify');
  assert.ok(!el('.target').value.includes('\n'));
  op('tree');
  input('.json-tree input','DevDeck');
  el('[data-pointer="/project"]').click();
  assert.equal(copied,'/project');
  op('source');
  input('.source','{ "a" : 5 }');
  assert.equal(el('.target').value,'{"a":5}');
  input('.source','{"z":1,"a":"<img>","a":2}');
  op('sort');
  assert.match(el('.codec-status').textContent,/重复键 1/);
  assert.equal(el('.target').value.indexOf('"a"'),4);
  op('escape');
  const escaped=el('.target').value;
  op('unescape');input('.source',escaped);
  assert.match(el('.target').value,/img/);
  op('clear');op('check');
  assert.equal(el('.target').value,'');
  input('.source','{"a":}');
  assert(el('.codec-status.bad'));
  op('base64');op('json');
  assert.equal(el('.source').value,'{"a":}');
});
test('large JSON edits discard stale work and resume the selected mode on return',async t=>{
  const {click,el,input}=await app(t);
  click('utility','json');
  el('[data-op=minify]').click();
  const huge='x'.repeat(65000);
  input('.source',JSON.stringify({huge}));
  input('.source','{ "a" : 3 }');
  await wait(150);
  assert.equal(el('.target').value,'{"a":3}');
  input('.source',JSON.stringify({huge}));
  el('[data-op=base64]').click();
  el('[data-op=json]').click();
  assert.equal(el('.target').value,JSON.stringify({huge}));
  el('[data-op=clear]').click();
  assert.equal(el('.target').value,'');
  assert(el('[data-op=save-result]').disabled);
});
test('Base64 encodes, decodes, handles invalid input, binary files and downloads locally',async t=>{
  const {win,click,el,input}=await app(t);
  click('utility','base64');
  const op=name=>el('[data-op="'+name+'"]').click();
  input('.source','你好');
  assert.equal(el('.target').value,'5L2g5aW9');
  el('#uri').click();
  assert.match(el('.target').value,/^data:text\/plain/);
  op('use');op('decode');
  assert.equal(el('.target').value,'你好');
  input('.source','xx!');
  assert(el('.codec-status.bad'));
  assert.equal(el('.target').value,'');
  input('.source','YQ==');
  assert.equal(el('.target').value,'a');
  op('encode');
  const file=el('.base64-panel input[type=file]');
  Object.defineProperty(file,'files',{value:[{name:'data.bin',type:'application/octet-stream',size:3,arrayBuffer:async()=>Uint8Array.of(255,0,254).buffer}]});
  file.dispatchEvent(new win.Event('change'));
  await until(()=>el('.target').value.includes('octet-stream'));
  op('use');op('decode');
  assert.match(el('.codec-status').textContent,/二进制/);
  let name;
  win.URL.createObjectURL=()=>'blob:local';
  win.HTMLAnchorElement.prototype.click=function(){name=this.download;};
  op('save-result');
  assert.equal(name,'DevDeck-Base64.bin');
});
test('speed test only starts on request, switches profiles, shows a history and stops on tab switch',async t=>{
  const calls=[];
  let tick=0,hold=false,cancelled=false;
  const {click,el}=await app(t,w=>{

    w.performance.now=()=>tick;
    w.fetch=async(url,opts)=>{
      calls.push(url);
      tick+=30;
      if (hold) return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>{cancelled=true;reject(Error());}));
      return {ok:true,arrayBuffer:async()=>({byteLength:Number(new URL(url).searchParams.get('bytes'))})};
    };
  });
  click('utility','speed');
  const op=name=>el('[data-op="'+name+'"]').click();
  assert.equal(calls.length,0);
  op('latency');op('start');
  await until(()=>!el('.speed-history').hidden);
  assert.equal(calls.length,13);
  assert.equal(el('[data-metric=latency]').textContent,'30.0');
  assert.equal(el('.meter-number').textContent,'30.0');
  assert.equal(el('.speed-plot').querySelectorAll('.lag-dot').length,12);
  el('[data-stat=jitter]').click();
  await until(()=>el('.meter-number').textContent==='0.0');
  op('quick');
  hold=true;op('start');
  await until(()=>calls.length>13);
  op('time');
  assert.equal(cancelled,true);
  op('speed');
  assert.equal(el('.speed-status').textContent,'已停止');
});

test('Template library is inert until selected and saves once per new source',async t=>{
  const {win,click,all,el,data,keys}=await app(t);
  const calls=win.demo.calls.length;
  click('templates');
  el('[data-pane=sources]').click();
  assert.equal(all('.preset').length,9);
  assert.equal(all('.preset').filter(el=>el.textContent.includes('可能需授权')).length,3);
  assert.equal(win.demo.feedCalls.length,0);
  assert.equal(data[keys.feeds],undefined);
  for(const p of win.GPTemplates){
    const button=el('[data-template="'+p.id+'"]');
    button.click();button.click();
    await until(()=>el('.templates #validation').textContent!=='');
    assert.equal(el('[data-template="'+p.id+'"]').disabled,true,p.id+' '+el('.templates #validation').textContent);
    assert(data[keys.feeds]?.some(f=>f.url===p.url),p.id);
    const feed=data[keys.feeds].at(-1);
    assert.equal(feed.kind,p.format==='JSON'?'json':'rss');
    assert.deepEqual(feed.rules,structuredClone(p.rules));
    assert.equal(feed.minutes,p.minutes);
    assert.equal(data[keys.workspace].at(-1).id,feed.id);
  }
  assert.equal(win.demo.calls.length,calls);
  assert.equal(win.demo.feedCalls.length,9);
  assert.equal(all('.ws-feed').length,9);
  assert.equal(new Set(data[keys.feeds].map(f=>f.id)).size,9);
  assert.equal(data[keys.feeds].find(f=>f.url.includes('algolia')).rules.items,'hits');
  click('close');
  click('templates');
  el('[data-pane=sources]').click();
  assert.equal(all('.preset:disabled').length,9);
});

test('Templates restore hidden settings at capacity and do not overwrite failed writes',async t=>{
  const {win,click,el,all,data,keys}=await app(t,w=>{
    w.demo.data[w.GP.keys.feeds]=Array.from({length:12},(_,i)=>w.GPFeeds.normalize({
      id:'feed-'+String(i).padStart(8,'0'),kind:'rss',title:'My source',limit:3,
      url:i?'https://example.org/'+i:w.GPTemplates[0].url
    }));
  });
  click('templates');
  el('[data-pane=sources]').click();
  assert.equal(all('.preset:disabled').length,8);
  const set=win.chrome.storage.local.set;
  win.chrome.storage.local.set=async()=>{throw Error('unavailable');};
  el('[data-template=hn]').click();
  await until(()=>el('.templates #validation').textContent.includes('重试'));
  assert.equal(all('.ws-feed').length,0);
  win.chrome.storage.local.set=set;
  el('[data-template=hn]').click();
  await until(()=>all('.ws-feed').length===1);
  assert.equal(data[keys.feeds].length,12);
  assert.equal(data[keys.workspace].at(-1).id,'feed-00000000');
  assert.equal(data[keys.feeds][0].limit,3);
  assert.equal(el('.ws-feed h2 span').textContent,'My source');
});

const leftFeed='feed-11110000',rightFeed='feed-22220000',groupId='group-11110000';
function groupFixture(w,group=false){
  const {keys}=w.GP;
  const feeds=w.demo.data[keys.feeds]=[
    w.GPFeeds.normalize({id:leftFeed,kind:'rss',url:'https://example.org/news.xml',title:'News',limit:1}),
    w.GPFeeds.normalize({id:rightFeed,kind:'json',url:'https://example.org/articles',title:'Projects',limit:1,
      rules:{items:'data.items',title:'name',value:'score',link:'url',summary:'author.name'}})
  ];
  w.demo.data[keys.workspace]=feeds.map(({id})=>({id}));
  if(group){
    w.demo.data[keys.groups]=[w.GPFeedGroups.normalize({id:groupId,title:'Combined',members:[leftFeed,rightFeed]},feeds)];
    w.demo.data[keys.workspace]=[{id:groupId}];
  }
}
test('group editor persists routed views over hidden sources, previews without fetching, and restores the same group',async t=>{
  const {win,el,all,click,data,keys,input}=await app(t,w=>groupFixture(w));
  const g=(action,key)=>el('[data-g="'+action+'"]'+(key==null?'':'[data-key="'+key+'"]')).click();
  const set=(key,value)=>input('[data-group-input="'+key+'"]',value);
  const press=action=>el('[data-edit="'+action+'"]').click();
  await until(()=>all('.ws-feed .feed-row').length===2);
  click('workspace');press('group');set('title','Tech <b>news</b>');
  g('member',leftFeed);g('member',leftFeed);
  assert.equal(el('[data-source-id]').dataset.sourceId,rightFeed);
  g('move',1);
  g('hide');g('tab','filter');set('exclude','轻量');g('match','all');
  g('tab','routes');g('new');set('name','开发');g('source',rightFeed);set('include','项目, 解析');
  g('field','title');g('new');set('name','文章');g('source',leftFeed);
  g('move',-1);g('routing','first');
  g('tab','members');g('member',leftFeed);
  assert.match(el('#validation').textContent,/路由/);
  g('tab','style');g('mode','cards');g('sort','value');g('dedupe','title');g('full','yes');g('showSource','yes');
  set('limit',2);g('preview');
  assert.equal(all('.source-preview .feed-row').length,2);
  assert.equal(win.demo.feedCalls.length,2);
  assert.equal(data[keys.groups],undefined);
  press('save');
  await until(()=>all('.ws-group .feed-row').length===2);
  assert.equal(all('.ws-feed').length,1);
  assert.equal(data[keys.feeds].length,2);
  assert.equal(data[keys.workspace][0].full,true);
  assert.equal(data[keys.groups][0].routes[0].name,'文章');
  assert.equal(el('.ws-group .ws-head h2').textContent,'Tech <b>news</b>');
  assert.equal(all('.ws-group .ws-head b').length,0);
  assert.equal(el('.ws-group .feed-cards .feed-origin').textContent,'Projects');
  el('[data-route="1"]').click();
  await until(()=>el('[data-route="1"]').getAttribute('aria-pressed')==='true');
  assert.equal(all('.ws-group .feed-row').length,1);
  assert.match(el('.ws-group .feed-row').textContent,/解析/);
  el('[data-route="0"]').click();
  await until(()=>el('.ws-group .feed-origin').textContent==='News');
  assert.equal(win.demo.feedCalls.length,2);
  assert.equal(win.demo.calls.length,0);
  el('.ws-group [data-feed=edit]').click();
  g('tab','routes');g('deleteRoute');press('close');
  assert.equal(data[keys.groups][0].routes.length,2);
  click('workspace');press('remove');press('save');
  await until(()=>all('.ws-group').length===0);
  assert.equal(data[keys.groups].length,1);
  click('workspace');el('[data-edit=add][data-id^=group-]').click();press('save');
  await until(()=>all('.ws-group .feed-row').length===2);
  assert.equal(data[keys.groups][0].routes.length,2);
  el('.ws-group [data-feed=edit]').click();g('delete');g('delete');press('save');
  await until(()=>data[keys.groups].length===0);
  assert.equal(data[keys.feeds].length,2);
});
test('shared groups refresh each dependency once, scope failures and only request permission for the clicked host',async t=>{
  const prompts=[];
  const {win,el,all,click,keys,data}=await app(t,w=>{
    groupFixture(w,true);
    const saved=w.demo.data[w.GP.keys.groups];
    saved.push({...saved[0],id:'group-22220000',members:[leftFeed],title:'Solo'});
    w.demo.data[w.GP.keys.workspace].push({id:leftFeed},{id:saved[1].id});
    w.demo.data[w.GP.keys.feeds][1].url='https://other.example.org/missing';
    w.chrome.permissions={request:async request=>{prompts.push(request);return false;}};
  });
  await until(()=>all('.ws-group .feed-row').length===8);
  assert.equal(win.demo.feedCalls.length,2);
  assert.equal(all('.ws-group [data-grant]').length,1);
  assert.equal(prompts.length,0);
  el('.ws-group [data-grant]').click();
  await until(()=>el('.group-status').textContent.includes('未授予'));
  assert.deepEqual(structuredClone(prompts),[{origins:['https://other.example.org/*']}]);
  click('refresh');
  await until(()=>win.demo.feedCalls.length===4);
  await until(()=>!el('.ws-group [data-feed=refresh]').disabled);
  el('#group-22220000 [data-feed=refresh]').click();
  await until(()=>win.demo.feedCalls.length===5);
  assert.equal(win.demo.feedCalls.filter(url=>url.includes('missing')).length,2);
  el('#'+leftFeed+' [data-feed=edit]').click();
  el('[data-delete]').click();el('[data-delete]').click();
  assert.match(el('#validation').textContent,/Combined/);
  el('[data-edit=close]').click();
  assert.equal(data[keys.feeds].length,2);
});
test('group editor rejects incomplete routes and invalid numbers, cancel keeps the original workspace',async t=>{
  const {el,keys,data,input,click,all}=await app(t,w=>groupFixture(w,true));
  const press=op=>el('[data-edit='+op+']').click();
  const g=(op,key)=>el('[data-g='+op+']'+(key?'[data-key='+key+']':'')).click();
  const set=(key,v)=>input('[data-group-input='+key+']',v);
  click('workspace');press('group');press('save');
  assert.match(el('#validation').textContent,/来源/);
  g('member',leftFeed);g('tab','routes');g('new');press('save');
  assert.match(el('#validation').textContent,/名称/);
  set('name','X');g('preview');
  assert.match(el('.source-preview').textContent,/关键词/);
  set('exclude','测试');g('tab','style');set('limit',51);press('save');
  assert.match(el('#validation').textContent,/50/);
  set('limit',3);g('tab','filter');set('hours',-1);press('save');
  assert.match(el('#validation').textContent,/小时/);
  press('close');
  assert.equal(data[keys.groups].length,1);
  assert.equal(all('.ws-group').length,1);
});
test('group-only storage changes update another tab without refetch, corrupt configs can be repaired',async t=>{
  let changed;
  const {win,keys,data,all,click,el}=await app(t,w=>{
    groupFixture(w,true);
    w.chrome.storage.onChanged={addListener:fn=>{changed=fn;}};
  });
  // The two fixture sources share all four canonical article links.
  await until(()=>all('.ws-group .feed-row').length===4);
  const saved=data[keys.groups][0];
  changed({[keys.groups]:{newValue:[{...saved,include:'解析',dedupe:'title',showSource:false}]}},'local');
  await until(()=>all('.ws-group .feed-row').length===1);
  assert.equal(all('.feed-origin').length,0);
  assert.equal(win.demo.feedCalls.length,2);
  changed({[keys.groups]:{newValue:[{...saved,members:['bad']}]}},'local');
  await until(()=>el('.ws-group').textContent.includes('检查分组'));
  click('workspace');
  assert.equal(all('.group-sources [aria-pressed=true]').length,0);
  el('[data-g=preview]').click();
  assert.match(el('.source-preview').textContent,/来源/);
});

test('large feed cache remains bounded and never becomes a truncated aggregate',async t=>{
  const session={},requests=[];
  const {win,el,all,keys,data,click,input}=await app(t,w=>{
    groupFixture(w);
    w.demo.data[w.GP.keys.workspace]=[{id:rightFeed}];
    w.chrome.storage.session={get:async()=>structuredClone(session),set:async o=>Object.assign(session,structuredClone(o)),
      remove:async key=>delete session[key]};
    const send=w.chrome.runtime.sendMessage;
    w.chrome.runtime.sendMessage=async m=>{
      if(m.source!=='feed')return send(m);
      requests.push(m.input.url);
      const items=Array.from({length:960},(_,i)=>({name:'Record '+i,score:i,url:'/item/'+i}));
      return {ok:true,value:{text:JSON.stringify({data:{items}})}};
    };
  });
  await until(()=>all('.feed-row').length===1);
  assert.equal(requests.length,1);
  assert.equal(Object.values(session)[0].rows.length,1);
  assert.ok(Buffer.byteLength(JSON.stringify(session))<49152);
  click('nav','favorites');click('nav','overview');
  await until(()=>all('.feed-row').length===1);
  assert.equal(requests.length,1);
  click('workspace');el('[data-edit=group]').click();
  el('[data-g=hide]').click();el('[data-g=tab][data-key=filter]').click();
  input('[data-group-input=include]','Record 959');
  el('[data-g=preview]').click();
  assert.match(el('.source-preview').textContent,/暂无样本/);
  el('[data-edit=save]').click();
  await until(()=>all('.ws-group .feed-row').length===1);
  assert.equal(el('.ws-group b').textContent,'Record 959');
  assert.equal(requests.length,2);
  assert.equal(data[keys.groups].length,1);
  assert.equal(win.demo.calls.length,0);
});

test('group refresh keeps focused items during a pending request, then replaces results in both groups',async t=>{
  const {win,el,all}=await app(t,w=>{
    groupFixture(w,true);
    const {keys}=w.GP;
    const saved=w.demo.data[keys.groups];
    saved[0].members=[leftFeed];
    saved.push({...saved[0],id:'group-99990000',title:'Also news'});
    w.demo.data[keys.workspace].push({id:saved[1].id});
  });
  await until(()=>all('.ws-group .feed-row').length===8);
  const pending=Promise.withResolvers();
  const send=win.chrome.runtime.sendMessage;
  let calls=0;
  win.chrome.runtime.sendMessage=msg=>{
    if(msg.source!=='feed')return send(msg);
    calls++;
    return pending.promise;
  };
  const item=el('.ws-group .feed-row');
  el('.ws-group [data-feed=refresh]').click();
  item.focus();
  await until(()=>all('.ws-group [data-feed=refresh]:disabled').length===2);
  assert.equal(item,win.document.activeElement);
  assert.equal(item,el('.ws-group .feed-row'));
  pending.resolve({ok:true,value:{text:'<rss><channel><item><title>Updated</title></item></channel></rss>'}});
  await until(()=>all('.ws-group .feed-row').length===2);
  assert.equal(calls,1);
  assert.deepEqual(all('.ws-group .feed-row b').map(n=>n.textContent),['Updated','Updated']);
  assert.equal(all('.ws-group [data-feed=refresh]:disabled').length,0);
});

test('cold template preview loads only schema and UI scripts before a user chooses to add a feed',async t=>{
  const {all,click}=await app(t,w=>{
    w.GPFeeds=w.GPFeedGroups=w.GPFeedFormat=w.GPFeedPanels=w.GPDeckVisual=w.GPTemplatePicker=w.GPDeckLibrary=w.GPDeckTransfer=undefined;
  });
  click('templates');
  const scripts=all('script[src]').map(node=>node.src.split('/').pop());
  assert.deepEqual(scripts.slice(-6),['feed-core.js','feed-groups.js','deck-visual.js','feed-templates.js','deck-transfer.js','deck-library.js']);
  assert(!scripts.includes('feed-format.js')&&!scripts.includes('feed-panel.js'));
});
test('workspace template packs are local until clicked, share dependencies with presets and commit only once',async t=>{
  const {win,keys,data,el,click,all}=await app(t);
  click('templates');
  assert.equal(all('.deck-pack').length,4);
  const tab=el('[data-pane=packs]');
  tab.dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  assert.equal(all('.preset').length,9);
  el('[data-pane=sources]').dispatchEvent(new win.KeyboardEvent('keydown',{key:'Home',bubbles:true}));
  assert.equal(win.demo.feedCalls.length,0);
  const save=win.chrome.storage.local.set;
  const writes=[];
  win.chrome.storage.local.set=async entries=>{writes.push(entries);return save(entries);};
  const add=el('[data-pack="1"]');
  add.click();add.click();
  await until(()=>el('[data-pack="1"]').disabled&&win.demo.feedCalls.length===3);
  assert.equal(writes.filter(x=>Object.hasOwn(x,keys.workspace)).length,1);
  assert.equal(data[keys.groups][0].routes.length,3);
  assert.equal(data[keys.feeds].length,3);
  assert.equal(all('.ws-feed:not(.ws-group)').length,0);
  el('[data-pane=sources]').click();
  el('[data-template=vue]').click();
  await until(()=>all('.ws-feed:not(.ws-group)').length===1);
  assert.equal(win.demo.feedCalls.length,3);
  assert.equal(data[keys.feeds].length,3);
  el('[data-pane=packs]').click();
  assert(el('[data-pack="1"]').disabled);
  el('[data-pack="3"]').click();
  await until(()=>el('[data-pack="3"]').disabled);
  assert.equal(win.demo.feedCalls.length,3);
});
test('sharing a group copies only its dependencies, handles clipboard errors and supports a full backup',async t=>{
  const {win,keys,data,el,all,input,click}=await app(t,w=>{
    groupFixture(w,true);
    const {keys}=w.GP;
    w.demo.data[keys.feeds].push({...w.demo.data[keys.feeds][0],id:'feed-99999990',title:'Hidden'});
    w.demo.data[keys.groups][0].routes=[{name:'Project',source:leftFeed,include:'<svg onload=fail>'}];
  });
  const before=structuredClone(data[keys.workspace]),calls=win.demo.feedCalls.length;
  click('templates');el('[data-pane=share]').click();
  assert.equal(all('[data-include]:checked').length,1);
  assert.equal(all('.deck-url').length,2);
  assert.equal(all('.deck-rules svg').length,0);
  el('[data-deck=copy]').click();
  await until(()=>el('#validation').textContent.includes('复制失败'));
  let copied;
  win.navigator.clipboard={writeText:async text=>{copied=JSON.parse(text);}};
  input('[data-name-input]','<b>News</b>');
  assert.equal(all('.deck-review b b').length,0);
  el('[data-deck=copy]').click();
  assert.equal(copied.title,'<b>News</b>');
  assert.equal(copied.feeds.length,2);
  assert.equal(copied.groups[0].routes[0].source,leftFeed);
  assert.deepEqual(copied.layout,before);
  el('[data-backup]').click();
  assert.equal(all('[data-include]:checked:disabled').length,4);
  el('[data-deck=copy]').click();
  assert.equal(copied.feeds.length,3);
  assert.deepEqual(copied.layout,before);
  el('[data-backup]').click();
  assert.equal(all('[data-include]:checked').length,1);
  el('[data-deck=toggle]').click();
  assert.equal(all('[data-include]:checked').length,4);
  el('[data-deck=toggle]').click();
  assert(el('[data-deck=copy]').disabled);
  el('[data-include]').click();
  let exported;
  win.GPToolbox.save=(blob,name)=>{exported={type:blob.type,name};};
  el('[data-deck=download]').click();
  assert.deepEqual(exported,{type:'application/json',name:'workspace.json'});
  assert.equal(win.demo.feedCalls.length,calls);
  assert.deepEqual(data[keys.workspace],before);
});
test('workspace import previews offline, rejects broken or stale drops and retries a failed write',async t=>{
  const {win,keys,data,el,input,all,click}=await app(t);
  const state={layout:[{id:'tools'},{id:leftFeed}],view:{},groups:[],feeds:[{id:leftFeed,kind:'rss',
    title:'<b>News</b>',url:'https://example.org/news.xml',rules:{}}]};
  const text=JSON.stringify(win.GPDeckTransfer.create(state,[], 'Updated'));
  click('templates');el('[data-pane=import]').click();
  const apply=()=>el('[data-deck=apply]');
  const drop=file=>el('.deck-drop').ondrop({preventDefault(){},dataTransfer:{files:[file]}});
  input('.deck-paste textarea','{');
  assert.match(el('#validation').textContent,/JSON/);
  assert(apply().disabled);
  drop({size:300000});
  assert.match(el('#validation').textContent,/256/);
  drop({size:1,text:async()=>{throw Error('bad');}});
  await until(()=>el('#validation').textContent.includes('读取失败'));
  const pending=Promise.withResolvers();
  drop({size:1,text:()=>pending.promise});
  input('.deck-paste textarea',text);
  pending.resolve('{}');
  await wait(10);
  assert.equal(all('.deck-result b b,.deck-cell b').length,0);
  assert.equal(all('.deck-url').length,1);
  assert(!apply().disabled);
  input('.deck-paste textarea','{}');
  assert(apply().disabled);
  drop({size:text.length,text:async()=>text});
  await until(()=>!apply().disabled);
  assert.equal(win.demo.feedCalls.length,0);
  const set=win.chrome.storage.local.set;
  win.chrome.storage.local.set=async()=>{throw Error('quota');};
  apply().click();
  await until(()=>el('#validation').textContent.includes('重试'));
  assert.equal(data[keys.workspace],undefined);
  assert.equal(data[keys.feeds],undefined);
  assert.equal(win.demo.feedCalls.length,0);
  win.chrome.storage.local.set=set;
  apply().click();apply().click();
  await until(()=>apply().disabled&&win.demo.feedCalls.length===1);
  assert.equal(data[keys.workspace].length,6);
  el('[data-mode=layout]').click();
  assert(!apply().disabled);
  apply().click();
  await until(()=>apply().disabled&&data[keys.workspace].length===2);
  assert.equal(win.demo.feedCalls.length,1);
  assert.equal(data[keys.feeds].length,1);
  assert.equal(data[keys.favorites].length,7);
});
test('templates report a full library without discarding anything and the visual editor tracks title changes',async t=>{
  const {win,el,click,input,data,keys}=await app(t,w=>{
    w.demo.data[w.GP.keys.feeds]=Array.from({length:12},(_,i)=>w.GPFeeds.normalize({
      id:'feed-'+String(i).padStart(8,'0'),url:'https://example.org/'+i,kind:'json'}));
  });
  click('templates');
  assert(el('[data-pack="1"]').disabled);
  el('[data-pane=import]').click();
  const sample={view:{},groups:[],layout:[{id:leftFeed}],feeds:[{id:leftFeed,kind:'rss',url:'https://example.org/extra'}]};
  input('.deck-paste textarea',JSON.stringify(win.GPDeckTransfer.create(sample,[],'Extra')));
  assert(el('[data-deck=apply]').disabled);
  assert.match(el('#validation').textContent,/容量/);
  assert.equal(data[keys.feeds].length,12);
  click('close');click('workspace');
  el('.deck-cell[data-id=top]').click();
  input('.ws-config input','Edited');
  assert.equal(el('.deck-cell[data-id=top] span').textContent,'Edited');
  assert.equal(el('.ws-row[data-id=top] span').textContent,'Edited');
});

test('repeated template previews preserve the DOM and recheck current storage without applying stale plans',async t=>{
  let changed;
  const {win,el,input,click,data,keys}=await app(t,w=>{
    w.chrome.storage.onChanged={addListener:fn=>{changed=fn;}};
    w.demo.data[w.GP.keys.workspace]=[];
  });
  const text=JSON.stringify(win.GPDeckTransfer.create({layout:[{id:'tools'}],feeds:[],groups:[],view:{}},[],'Tools'));
  click('templates');el('[data-pane=import]').click();
  const paste=()=>input('.deck-paste textarea',text);
  paste();
  const preview=el('.deck-review');
  const apply=el('[data-deck=apply]');
  assert(!apply.disabled);
  changed({[keys.workspace]:{newValue:[{id:'tools',title:'Keep me'}]}},'local');
  paste();
  assert.equal(el('.deck-review'),preview);
  assert(apply.disabled);
  assert.equal(win.demo.feedCalls.length,0);
  assert.equal(data[keys.workspace].length,0);
  input('.deck-paste textarea','{}');
  assert(!preview.isConnected);
  assert(apply.disabled);
  paste();
  assert.notEqual(el('.deck-review'),preview);
  el('[data-mode=layout]').click();
  assert(!apply.disabled);
});
test('template source picker distinguishes field mappings at the same URL and keeps local settings',async t=>{
  const {win,click,el,data,keys}=await app(t,w=>{
    const source=w.GPTemplates.find(item=>item.id==='dev');
    w.demo.data[w.GP.keys.feeds]=[w.GPFeeds.normalize({id:leftFeed,kind:'json',url:source.url,
      title:'Authors',minutes:0,rules:{title:'user.name'}})];
    w.demo.data[w.GP.keys.workspace]=[{id:leftFeed}];
  });
  const original=structuredClone(data[keys.feeds][0]);
  await until(()=>win.demo.feedCalls.length===1);
  click('templates');el('[data-pane=sources]').click();
  const preset=()=>el('[data-template=dev]');
  assert(!preset().disabled);
  preset().click();
  await until(()=>data[keys.feeds].length===2&&win.demo.feedCalls.length===2);
  assert.deepEqual(data[keys.feeds][0],original);
  assert.equal(data[keys.feeds][1].rules.title,'title');
  assert(preset().disabled);
  preset().click();
  assert.equal(win.demo.feedCalls.length,2);
});
test('template pack and pasted share stay inactive after local changes to presentation and routes',async t=>{
  const {win,click,el,input,data,keys}=await app(t,w=>{
    const feed=w.GPTemplateFeed(w.GPTemplates.find(item=>item.id==='vue'),zh=>zh);
    const other=['vscode','node'].map(key=>w.GPTemplateFeed(w.GPTemplates.find(item=>item.id===key),zh=>zh));
    const feeds=w.demo.data[w.GP.keys.feeds]=[{...feed,title:'Custom',minutes:0,mode:'cards'},...other];
    const groups=w.demo.data[w.GP.keys.groups]=[w.GPFeedGroups.normalize({id:'group-00000001',title:'Local',
      members:feeds.map(f=>f.id),routes:[{name:'Mine',source:feed.id,include:'stable'}]},feeds)];
    w.demo.data[w.GP.keys.workspace]=[{id:groups[0].id}];
  });
  await until(()=>win.demo.feedCalls.length===3);
  const before=JSON.stringify(data[keys.groups]);
  click('templates');
  assert(el('[data-pack="1"]').disabled);
  el('[data-pane=import]').click();
  const library={layout:data[keys.workspace],groups:structuredClone(data[keys.groups]),feeds:structuredClone(data[keys.feeds]),view:{}};
  library.feeds[0].title='Original';
  library.groups[0].title='Earlier';
  library.groups[0].routes[0].include='beta';
  input('.deck-paste textarea',JSON.stringify(win.GPDeckTransfer.create(library,[],'Original')));
  assert(el('[data-deck=apply]').disabled);
  assert.equal(JSON.stringify(data[keys.groups]),before);
  assert.equal(win.demo.feedCalls.length,3);
});
