'use strict';

// Portable templates contain declarative options only. No storage dumps or remote template URLs.
globalThis.GPDeckTransfer=(()=>{
  const {isFeed,isGroup,normalize,modules,maxGroups}=GPWorkspace;
  const {fail,maxSources}=GPFeeds;
  const maxBytes=256*1024;
  const size=text=>new TextEncoder().encode(text).length;
  const unique=items=>new Set(items.map(item=>item.id)).size===items.length;
  const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const validName=value=>typeof value==='string'&&value.trim()&&value.length<=48&&!/[\u0000-\u001f]/.test(value);
  // Reject unknown keys, broken references and values that the ordinary editor would silently drop.
  function conforms(value,clean){
    if(Array.isArray(value))return Array.isArray(clean)&&value.length===clean.length&&value.every((v,i)=>conforms(v,clean[i]));
    if(plain(value))return plain(clean)&&Object.keys(value).every(k=>Object.hasOwn(clean,k)&&conforms(value[k],clean[k]));
    return value===clean;
  }
  function safe(data){
    const text=JSON.stringify(data);
    if(size(text)>maxBytes)fail('large');
    if(/(?:gh[pousr]_|github_pat_|sk-[a-z]+-)[A-Za-z0-9_-]{16,}|Bearer\s+\S{12,}/i.test(text))fail('sensitive');
    for(const feed of data.feeds){
      const url=new URL(feed.url);
      for(const key of url.searchParams.keys())
        if(/(?:token|secret|credential|signature|password|passwd|session|authorization|auth|apikey|privatekey|accesskey|^key$|^sig$)/i.test(key.replace(/[^a-z]/gi,'')))fail('sensitive');
    }
    return data;
  }
  function create({layout,feeds,groups,view},tools,title,selection=null){
    if(!validName(title))fail('name');
    const chosen=selection&&new Set(selection);
    const entries=chosen?layout.filter(item=>chosen.has(item.id)):layout.slice();
    if(chosen){
      for(const {id} of [...feeds,...groups])if(chosen.has(id)&&!entries.some(item=>item.id===id))entries.push({id});
      if(!entries.length)fail('empty');
    }
    const included=groups.filter(g=>!chosen||chosen.has(g.id));
    const dependencies=new Set(included.flatMap(g=>g.members));
    const sources=feeds.filter(f=>!chosen||chosen.has(f.id)||dependencies.has(f.id)).map(GPFeeds.normalize);
    const aggregates=included.map(g=>GPFeedGroups.normalize(g,sources));
    const dashboard=normalize(entries,tools,sources,aggregates);
    const metrics={};
    for(const {id} of dashboard)if(isRank(id))metrics[id]=view[id+'Metric']==='forks'?'forks':'stars';
    return safe({format:'devdeck',schema:1,title:title.trim(),layout:dashboard,metrics,feeds:sources,groups:aggregates});
  }
  const isRank=id=>modules.list.some(m=>m.rank&&m.id===id);
  function parse(text,tools){
    if(typeof text!=='string'||text.length>maxBytes||size(text)>maxBytes)fail('large');
    let raw;
    try{raw=JSON.parse(text.trim());}catch{fail('json');}
    if(!plain(raw)||raw.format!=='devdeck'||raw.schema!==1)fail('version');
    const {layout,feeds,groups,metrics,title}=raw;
    if(!validName(title)||!plain(metrics)||![feeds,groups,layout].every(list=>Array.isArray(list)&&list.every(plain)))fail('invalid');
    if(feeds.length>maxSources||groups.length>maxGroups||layout.length>modules.list.length+feeds.length+groups.length)fail('capacity');
    if(![feeds,groups,layout].every(unique))fail('invalid');
    const view={};
    for(const [key,value] of Object.entries(metrics)){
      if(!isRank(key)||!['stars','forks'].includes(value))fail('invalid');
      view[key+'Metric']=value;
    }
    try{
      const data=create({layout,feeds,groups,view},tools,title);
      if(!conforms(raw,data))fail('invalid');
      return data;
    }catch(err){
      if(['sensitive','url','large'].includes(err.code))throw err;
      fail('invalid');
    }
  }
  // Reserve exact matches first. A relaxed match must not steal an intentional second copy.
  function attach(existing,items,normalizeItem,prefix,ids,reuse){
    if(!items.length)return existing;
    const all=existing.slice(),available=[];
    const fingerprint=({id,...rest})=>JSON.stringify(rest);
    const describe=item=>({id:item.id,key:fingerprint(item),match:reuse?.(item)});
    for(const item of existing){
      try{available.push(describe(normalizeItem(item)));}catch{/* Keep invalid local entries for repair. */}
    }
    const incoming=items.map(describe);
    function pair(matches){
      for(const item of incoming){
        if(ids.has(item.id))continue;
        const index=available.findIndex(other=>matches(item,other));
        if(index<0)continue;
        ids.set(item.id,available.splice(index,1)[0].id);
      }
    }
    pair((a,b)=>a.id===b.id&&a.key===b.key);
    pair((a,b)=>a.key===b.key);
    if(reuse){
      pair((a,b)=>a.id===b.id&&a.match===b.match);
      pair((a,b)=>a.match===b.match);
    }
    for(const item of items){
      if(ids.has(item.id))continue;
      const id=all.some(s=>s.id===item.id)?prefix+crypto.randomUUID():item.id;
      all.push({...item,id});
      ids.set(item.id,id);
    }
    return all;
  }
  // Append keeps local preferences. A new group can intentionally route the same sources differently.
  const groupIdentity=g=>JSON.stringify([g.id,g.members.slice().sort()]);
  function plan(current,data,replace=false){
    const ids=new Map();
    const feeds=attach(current.feeds,data.feeds,GPFeeds.normalize,'feed-',ids,replace?null:GPFeeds.signature);
    const mapped=data.groups.map(g=>({...g,members:g.members.map(id=>ids.get(id)),
      routes:g.routes.map(r=>({...r,source:r.source?ids.get(r.source):''}))}));
    const groups=attach(current.groups,mapped,g=>GPFeedGroups.normalize(g,feeds),'group-',ids,replace?null:groupIdentity);
    if(feeds.length>maxSources||groups.length>maxGroups)fail('capacity');
    const layout=replace?[]:current.layout.slice(),changed={};
    for(const item of data.layout){
      const id=isFeed(item.id)||isGroup(item.id)?ids.get(item.id):item.id;
      if(layout.some(m=>m.id===id))continue;
      layout.push({...item,id});
      if(isRank(id)&&current.view[id+'Metric']!==data.metrics[id])changed[id+'Metric']=data.metrics[id];
    }
    const updated=feeds.length!==current.feeds.length||groups.length!==current.groups.length||
      JSON.stringify(layout)!==JSON.stringify(current.layout)||Object.keys(changed).length>0;
    return {layout,feeds,groups,changed,updated};
  }
  return {create,parse,plan,maxBytes};
})();
