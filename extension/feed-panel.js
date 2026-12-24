'use strict';

globalThis.GPFeedPanels=(()=>{
  const {icon,esc}=Graphic;
  const prefix='devdeck.feed-view.v1.';
  const day=86400000;
  const message=(code,t)=>({
    url:t('请填写公开 HTTPS 地址','Use a public HTTPS URL'),
    sensitive:t('请使用不含密钥的公开地址','Use a URL without credentials'),
    count:t('显示数量为 1–20','Show 1–20 items'),
    interval:t('刷新间隔为 5–1440 分钟，0 为手动','Use 5–1440 min, or 0 for manual'),
    rule:t('字段路径格式有误','Invalid field path'),
    json:t('响应不是有效 JSON','Invalid JSON'),
    xml:t('请检查 RSS 或 Atom 地址','Check the RSS or Atom URL'),
    fields:t('没有匹配的标题或数值','No matching title or value'),
    path:t('找不到列表路径','List path not found'),
    denied:t('服务拒绝访问','Access denied'),
    network:t('无法连接或跨域受限','Network or cross-origin error'),
    limited:t('请求受限，稍后再试','Rate limited. Try later.'),
    oversize:t('响应超过 1 MiB','Response exceeds 1 MiB'),
    timeout:t('请求超时','Request timed out'),
    http:t('服务响应异常','HTTP error'),
    permission:t('未授予此站点访问权','Site access not granted'),
    noResults:t('暂无内容','No entries')
  })[code]||t('读取失败，请检查配置','Check source settings');
  const dates=new Map();
  function dayLabel(date,locale){
    if(!dates.has(locale))dates.set(locale,new Intl.DateTimeFormat(locale,{month:'short',day:'numeric'}));
    return dates.get(locale).format(date);
  }
  function content(feed,rows,t) {
    if(!rows?.length)return '<div class="feed-empty">'+message('noResults',t)+'</div>';
    const number=feed.mode==='number';
    return '<div class="feed-rows feed-'+feed.mode+'">'+rows.map(row=>{
      const title=esc(row.title),value=esc(row.value);
      const href=GPFeedFormat.link(row.link,feed.url);
      const tag=href?'a':'div';
      const date=row.time!=null && Number.isFinite(row.time)?new Date(row.time):null;
      const stamp=date && Number.isFinite(date.getTime())?'<time title="'+esc(date.toLocaleString())+'">'+
        esc(dayLabel(date,t('zh-CN','en')))+'</time>':'';
      return '<'+tag+' class="feed-row"'+(href?' target="_blank" rel="noopener noreferrer" href="'+esc(href)+'"':'')+
        ' title="'+esc([row.title,row.summary,row.value].filter(Boolean).join(' · '))+'">'+
        (number?'<strong>'+value+'</strong>':'')+
        '<span class="feed-text"><b>'+title+'</b>'+(feed.mode!=='list'&&row.summary?'<small>'+esc(row.summary)+'</small>':'')+'</span>'+
        (row.source?'<span class="feed-origin" title="'+esc(row.source)+'">'+esc(row.source)+'</span>':'')+
        (value&&!number?'<strong>'+value+'</strong>':'')+stamp+'</'+tag+'>';
    }).join('')+'</div>';
  }
  const host=feed=>new URL(feed.url).hostname;
  function prompt(feed,t) {
    if(!globalThis.chrome?.permissions?.request)return '';
    const name=esc(host(feed));
    return '<button type="button" class="link" data-grant title="'+name+'">'+
      t('允许访问 ','Allow ')+name+'</button>';
  }
  async function grant(feed) {
    const origin=new URL(GPFeeds.endpoint(feed.url)).origin;
    const allowed=await chrome.permissions.request({origins:[origin+'/*']}).catch(()=>false);
    if(!allowed)GPFeeds.fail('permission');
  }
  function create({send,t,session,clock=Date.now}) {
    const states=new Map(),mapped=GPRuntime.flights();
    let timer,groups,reads,auto=true;
    const compactKey=feed=>[feed.limit,feed.sort,feed.mode==='number'].join(':');
    const alive=state=>states.get(state.feed.id)===state;
    function paint(state) {
      if(!alive(state))return;
      const {feed,loading,ts}=state;
      groups?.update(feed.id);
      const container=document.getElementById(feed.id);
      if(!container)return;
      let {error,rows}=state;
      if(rows)try{rows=GPFeedFormat.select(feed,rows);}catch(err){rows=null;error=err.code;}
      const name=feed.title||host(feed);
      const time=ts?new Date(ts).toLocaleTimeString(t('zh-CN','en'),{hour:'2-digit',minute:'2-digit',hour12:false}):'';
      const button=(op,symbol,title)=>'<button type="button" data-feed="'+op+'" class="tool" aria-label="'+title+'" title="'+title+'"'+
        (loading&&op==='refresh'?' disabled':'')+'>'+icon(symbol,15)+'</button>';
      container.innerHTML='<div class="ws-head"><h2 title="'+esc(name)+'">'+icon(feed.kind==='rss'?'globe':'braces',17)+
        '<span>'+esc(name)+'</span></h2><small title="'+esc(host(feed))+'">'+(loading?t('更新中','Loading'):time)+'</small>'+
        button('refresh','refresh-cw',t('刷新','Refresh'))+button('edit','pencil',t('配置数据源','Edit source'))+'</div>'+
        (error?'<div class="feed-status">'+esc(message(error,t))+(rows?t(' · 已缓存',' · Cached'):'')+
          (error==='network'||error==='permission'?prompt(feed,t):'')+'</div>':'')+
        (rows?content(feed,rows,t):!error?'<div class="feed-empty">'+(loading?t('加载中…','Loading…'):t('刷新以加载','Refresh to load'))+'</div>':'');
    }
    function schedule(){
      clearTimeout(timer);
      if(!auto||document.hidden)return;
      let next=Infinity;
      for(const s of states.values())if(!s.loading&&s.feed.minutes)next=Math.min(next,s.due);
      if(Number.isFinite(next))timer=setTimeout(run,Math.max(1000,next-clock()));
    }
    async function cache(key,result,feed) {
      if(!session)return;
      const fits=entry=>entry.rows.length<=850&&new TextEncoder().encode(JSON.stringify(entry)).length<=49152;
      let saved=result;
      // A large mapping must not defeat the old standalone cache, or silently truncate a group.
      if(!fits(saved)){
        try{
          saved={...result,compact:compactKey(feed),rows:GPFeedFormat.select(feed,result.rows)};
          if(!fits(saved))return session.remove(key).catch(()=>{});
        }catch{return session.remove(key).catch(()=>{});}
      }
      await session.set({[key]:saved}).catch(()=>{});
    }
    // Read the active keys in one storage round trip, including overlapping group refreshes.
    function readSession(key){
      if(!session)return;
      if(!reads){
        const keys=new Set();
        const task=Promise.resolve().then(()=>{
          reads=null;
          return session.get([...keys]);
        }).catch(()=>null);
        reads={keys,task};
      }
      reads.keys.add(key);
      return reads.task;
    }
    function load(state,force=false){
      if(!alive(state))return;
      if(state.loading)return state.pending;
      state.loading=true;
      state.pending=update(state,force);
      return state.pending;
    }
    async function update(state,force) {
      const {feed,sig}=state,key=prefix+feed.id;
      state.error='';
      paint(state);
      try{
        const cached=await readSession(key);
        if(!alive(state))return;
        let saved=cached?.[key];
        const now=clock(),shared=state.shared;
        state.shared=undefined;
        // A layout swap may remap an ID without changing the address or field mapping.
        if(!force&&shared&&shared.ts<=now&&now-shared.ts<(feed.minutes||1440)*60000&&
           (saved?.sig!==sig||saved.compact||saved.ts<shared.ts||saved.ts>now||!Array.isArray(saved.rows)))saved=shared;
        if(saved?.sig===sig && (!saved.compact||!state.grouped&&saved.compact===compactKey(feed)) &&
           saved.ts<=now && now-saved.ts<day && saved.ts>(state.ts||0) && Array.isArray(saved.rows)){
          state.compact=saved.compact;
          state.ts=saved.ts;
          state.rows=saved.rows;
          state.due=state.ts+(feed.minutes||1440)*60000;
          if(saved===shared)await cache(key,saved,feed);
          if(!force && state.due>now)return;
          paint(state);
        }
        // Separate source IDs can share a mapping. The worker also joins URLs with different mappings.
        const result=await mapped.run(sig,async()=>{
          const response=await send('query',{source:'feed',input:{url:feed.url}});
          if(globalThis.requestIdleCallback && response.text.length>32768)
            await new Promise(resolve=>requestIdleCallback(()=>resolve(),{timeout:300}));
          if(![...states.values()].some(s=>s.sig===sig))GPFeeds.fail('changed');
          return {sig,ts:clock(),rows:GPFeedFormat.records(feed,response.text)};
        });
        if(!alive(state))return;
        state.rows=result.rows;
        state.compact=undefined;
        state.ts=result.ts;
        state.due=result.ts+(feed.minutes||1440)*60000;
        await cache(key,result,feed);
      }catch(err){
        state.error=err.code||'format';
        state.due=clock()+Math.max(5,feed.minutes)*60000;
        if(state.ts && clock()-state.ts>=day){state.ts=0;state.rows=null;}
      }finally{
        state.pending=null;
        state.loading=false;
        paint(state);
        schedule();
      }
    }
    function run(force=false) {
      if(document.hidden)return;
      for(const s of states.values())if(force||!s.due||auto&&s.feed.minutes&&s.due<=clock())load(s,force);
      schedule();
    }
    function mount(feeds,enabled,previews,aggregates=[]) {
      auto=enabled;
      if(aggregates.length&&!groups)groups=GPGroupPanels({states,t,clock});
      groups?.mount(aggregates);
      const members=new Set(aggregates.flatMap(g=>g.members));
      const active=new Set(feeds.map(feed=>feed.id));
      const fresh=new Map(),now=clock();
      for(const s of states.values()){
        if(!s.rows||s.error||s.compact||s.loading||s.due<=now||s.ts>now)continue;
        if(s.ts>(fresh.get(s.sig)?.ts||0))fresh.set(s.sig,{sig:s.sig,rows:s.rows,ts:s.ts});
      }
      for(const id of states.keys())if(!active.has(id))states.delete(id);
      for(const raw of feeds){
        let feed;
        try{feed=GPFeeds.normalize(raw);}catch(err){
          states.delete(raw.id);
          const root=document.getElementById(raw.id);
          if(root)root.textContent=message(err.code,t);
          continue;
        }
        const sig=GPFeeds.signature(feed);
        let state=states.get(feed.id);
        if(!state||state.sig!==sig||state.compact&&(members.has(feed.id)||state.compact!==compactKey(feed))){
          state={sig,feed,due:0,shared:fresh.get(sig)};
          states.set(feed.id,state);
        }
        const preview=previews?.get(feed.id);
        if(preview?.sig===sig && preview.ts>(state.ts||0) && clock()-preview.ts<60000){
          state={...preview,feed};
          states.set(feed.id,state);
          cache(prefix+feed.id,preview,feed);
        }
        if(state.ts&&!state.error)state.due=state.ts+(feed.minutes||1440)*60000;
        const changed=state.feed.title!==feed.title;
        state.grouped=members.has(feed.id);
        state.feed=feed;
        if(changed||preview||document.getElementById(feed.id))paint(state);
      }
      run();
      schedule();
    }
    async function refresh(id,allow=false) {
      const members=groups?.members(id);
      if(members)return Promise.all(members.map(member=>refresh(member)));
      const state=states.get(id);
      if(!state||allow&&state.loading)return;
      if(allow)try{await grant(state.feed);}catch(err){state.error='permission';paint(state);return;}
      return load(state,true);
    }
    function clear(reset=false) {
      clearTimeout(timer);
      mapped.clear();
      if(!reset)groups?.clear();
      const previous=[...states.values()];
      states.clear();
      if(reset)for(const {feed,sig,grouped} of previous){
        const next={feed,sig,grouped,due:0};
        states.set(feed.id,next);
        paint(next);
      }
    }
    return {mount,refresh,run,clear,route:(id,index)=>groups?.select(id,index),sample:id=>states.get(id)};
  }
  return {create,content,message,prompt,grant,prefix};
})();
