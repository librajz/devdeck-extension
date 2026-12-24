'use strict';

// Persist only module options. Existing view, library and query keys remain independent.
globalThis.GPWorkspace=(()=>{
  const cards=['stars','forks','repos','saved'];
  const modules=GPRuntime.registry([
    {id:'summary',label:['数据概览','Summary'],icon:'chart-no-axes-combined',full:true},
    {id:'top',label:['热门榜单','Top repositories'],icon:'trophy',rank:true},
    {id:'watch',label:['关注关键词','Keywords'],icon:'tag',rank:true},
    {id:'list',label:['仓库列表','Repository list'],icon:'list',full:true,rank:true},
    {id:'favorites',label:['我的收藏','Favorites'],icon:'bookmark',short:true},
    {id:'tools',label:['快捷工具','Quick tools'],icon:'wrench',short:true}
  ]);
  const defaults=()=>['summary','top','watch','list'].map(id=>({id}));
  const isFeed=id=>typeof id==='string' && /^feed-[a-f0-9-]{8,40}$/.test(id);
  const isGroup=id=>typeof id==='string' && /^group-[a-f0-9-]{8,40}$/.test(id);
  const maxGroups=8;
  const feedModule=Object.freeze({label:['数据源','Feed'],icon:'globe',short:true});
  const groupModule=Object.freeze({label:['聚合分组','Feed group'],icon:'folder',short:true});
  const definition=id=>isFeed(id)?feedModule:isGroup(id)?groupModule:modules.get(id);
  function normalize(raw,toolIds,feeds=[],groups=[]) {
    if (!Array.isArray(raw)) return defaults();
    const found=new Map();
    for (const item of raw.slice(0,32)) {
      const id=item?.id;
      if (found.has(id))continue;
      if (isFeed(id)||isGroup(id)) {
        const library=isFeed(id)?feeds:groups;
        if (library.some(entry=>entry.id===id))found.set(id,item.full===true?{id,full:true}:{id});
        continue;
      }
      if (!modules.list.some(m=>m.id===id))continue;
      const value={id};
      if (!modules.get(id).full && item.full===true) value.full=true;
      if (id!=='summary' && typeof item.title==='string') {
        const title=GP.clean(item.title,24);
        if (title) value.title=title;
      }
      const allowed=id==='summary'?cards:id==='tools'?toolIds:null;
      if (allowed && Array.isArray(item.items)) {
        const selected=allowed.filter(k=>item.items.includes(k));
        if (selected.length && selected.length<allowed.length) value.items=selected;
      }
      if (id==='favorites') {
        if (item.sort==='stars') value.sort='stars';
        if ([5,10].includes(item.limit)) value.limit=item.limit;
      }
      found.set(id,value);
    }
    // An intentionally empty workspace can be edited; unrecognized schemas recover safely.
    return raw.length && !found.size?defaults():[...found.values()];
  }
  function sources(layout,search=false) {
    const active=new Set();
    for(const entry of layout) {
      if (definition(entry.id).rank) active.add(entry.id);
      if (entry.id==='summary' && (entry.items||cards).some(k=>k!=='saved')) active.add('top');
    }
    if (search) active.add('list');
    return [...active];
  }
  // Avoid stretching a short tool strip to the height of a ten-row board.
  function rows(layout) {
    const out=[];
    const flex=item=>item && !item.full && !definition(item.id).full;
    for (let i=0;i<layout.length;i++) {
      const first=layout[i],next=layout[i+1];
      const pair=flex(first) && flex(next) && definition(first.id).short===definition(next.id).short;
      out.push(pair?[first,layout[++i]]:[first]);
    }
    return out;
  }
  function move(layout,from,to) {
    if (from===to || !Number.isInteger(from) || !Number.isInteger(to) ||
        from<0 || to<0 || from>=layout.length || to>=layout.length) return false;
    layout.splice(to,0,layout.splice(from,1)[0]);
    return true;
  }
  return {modules,cards,defaults,normalize,sources,rows,move,isFeed,isGroup,maxGroups,definition};
})();
