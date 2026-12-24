'use strict';

// A group only references local feed IDs. Routes never fetch or forward data.
globalThis.GPFeedGroups=(()=>{
  const maxRoutes=8;
  const clean=(s,n)=>typeof s==='string'?s.trim().replace(/\s+/g,' ').slice(0,n):'';
  const fold=s=>s.normalize('NFKC').toLowerCase();
  const words=s=>[...new Set(fold(s).split(/[,，、]/).map(w=>w.trim()).filter(Boolean))];
  const pick=(key,options)=>options.includes(key)?key:options[0];
  const fail=GPFeeds.fail;
  function filter(input) {
    const include=clean(input.include,160),exclude=clean(input.exclude,160);
    if(words(include).length>12||words(exclude).length>12)fail('terms');
    return {field:pick(input.field,['text','title','summary','host']),match:pick(input.match,['any','all']),include,exclude};
  }
  function normalize(raw,feeds) {
    if(!GPWorkspace.isGroup(raw?.id)||!Array.isArray(raw.members))fail('group');
    const title=clean(raw.title,40);
    if(!title)fail('groupTitle');
    const members=[...new Set(raw.members)];
    const valid=new Set(feeds.map(f=>f.id));
    if(!members.length||members.length>GPFeeds.maxSources||members.some(id=>!GPWorkspace.isFeed(id)||!valid.has(id)))fail('members');
    const limit=Number(raw.limit??10),hours=Number(raw.hours||0);
    const min=raw.min==null||raw.min===''?'':Number(raw.min);
    if(!Number.isInteger(limit)||limit<1||limit>50)fail('groupLimit');
    if(!Number.isInteger(hours)||hours<0||hours>8760||min!==''&&!Number.isFinite(min))fail('range');
    const names=new Set(['全部','其他','all','other']);
    if(raw.routes!=null&&(!Array.isArray(raw.routes)||raw.routes.length>maxRoutes))fail('route');
    const routes=(raw.routes||[]).map(rule=>{
      const name=clean(rule?.name,24),source=rule?.source||'';
      if(!name||names.has(fold(name))||source&&!members.includes(source))fail('route');
      names.add(fold(name));
      const condition=filter(rule);
      if(!source&&!words(condition.include).length&&!words(condition.exclude).length)fail('emptyRoute');
      return {name,source,...condition};
    });
    return {id:raw.id,title,members,...filter(raw),min,hours,routes,limit,
      routing:pick(raw.routing,['multi','first']),mode:pick(raw.mode,['list','cards']),
      sort:pick(raw.sort,['date','value','source','mix']),dedupe:pick(raw.dedupe,['link','title','either','none']),
      showSource:raw.showSource!==false};
  }
  const metadata=new WeakMap();
  function meta(row){
    let data=metadata.get(row);
    if(!data)metadata.set(row,data={});
    return data;
  }
  function urlInfo(row) {
    if(!row.link)return {link:'',host:''};
    const data=meta(row);
    if(!data.url){
      try{
        const url=new URL(row.link);
        if(!/^#[!/]/.test(url.hash))url.hash='';
        const query=new URLSearchParams();
        for(const [key,val] of url.searchParams)if(!/^(utm_.+|fbclid|gclid|msclkid)$/i.test(key))query.append(key,val);
        query.sort();
        url.search=query.toString();
        data.url={link:url.href,host:url.hostname};
      }catch{data.url={link:'',host:''};}
    }
    return data.url;
  }
  function field(row,key) {
    if(key==='host')return urlInfo(row).host;
    const data=meta(row);
    return data[key]??=fold(key==='text'?row.title+'\n'+row.summary:row[key]||'');
  }
  function predicate(rule) {
    const include=words(rule.include),exclude=words(rule.exclude);
    return (row,id)=>{
      if(rule.source&&rule.source!==id)return false;
      if(!include.length&&!exclude.length)return true;
      const value=field(row,rule.field);
      const has=word=>value.includes(word);
      return !exclude.some(has)&&(!include.length||(rule.match==='all'?include.every(has):include.some(has)));
    };
  }
  // Only the selected route is materialized. Deduplication keeps the first record in final sort order.
  function merge(group,states,route=-1,now=Date.now()){
    const test=predicate(group),rules=group.routes.map(predicate);
    const cutoff=now-group.hours*3600000;
    function routed(row,id) {
      if(route<0)return true;
      if(route===rules.length||group.routing==='first'){
        const first=rules.findIndex(matches=>matches(row,id));
        return (first<0?rules.length:first)===route;
      }
      return !!rules[route]?.(row,id);
    }
    const candidates=[],numeric=group.min!==''||group.sort==='value';
    for(const id of group.members){
      const state=states.get(id);
      if(!state?.rows)continue;
      let position=0;
      for(const row of state.rows){
        if(group.hours&&(row.time==null||row.time<cutoff||row.time>now))continue;
        const value=numeric&&row.value!==''&&Number.isFinite(Number(row.value))?Number(row.value):-Infinity;
        if(group.min!==''&&value<group.min||!test(row,id)||!routed(row,id))continue;
        candidates.push({row,id,position:position++,value});
      }
    }
    if(group.sort==='date')candidates.sort((a,b)=>(b.row.time??-Infinity)-(a.row.time??-Infinity));
    if(group.sort==='value')candidates.sort((a,b)=>b.value-a.value);
    if(group.sort==='mix')candidates.sort((a,b)=>a.position-b.position);
    const links=new Set(),titles=new Set(),result=[];
    for(const {row,id} of candidates){
      const link=group.dedupe==='either'||group.dedupe==='link'?urlInfo(row).link:'';
      const title=group.dedupe==='either'||group.dedupe==='title'?field(row,'title').replace(/\s+/g,' ').trim():'';
      if(link&&links.has(link)||title&&titles.has(title))continue;
      if(link)links.add(link);
      if(title)titles.add(title);
      const {feed}=states.get(id);
      const source=group.showSource?feed.title||new URL(feed.url).hostname:'';
      result.push({...row,source});
      if(result.length===group.limit)break;
    }
    return result;
  }
  // Each mounted group retains at most three short results. Source arrays are replaced on update.
  function projector(group){
    const inputs=[],recent=new Map();
    return (states,route=-1,now=Date.now())=>{
      // Sliding windows can change even when no source has refreshed.
      if(group.hours)return merge(group,states,route,now);
      for(let i=0;i<group.members.length;i++){
        const state=states.get(group.members[i]);
        const rows=state?.rows,label=state?.feed.title||state?.feed.url;
        const old=inputs[i];
        if(old&&old.rows===rows&&old.label===label)continue;
        inputs[i]={rows,label};
        recent.clear();
      }
      let result=recent.get(route);
      if(result)recent.delete(route);
      else result=merge(group,states,route,now);
      recent.set(route,result);
      if(recent.size>3)recent.delete(recent.keys().next().value);
      return result;
    };
  }
  const message=(code,t)=>({
    groupTitle:t('填写分组名称','Enter a group name'),
    members:t('至少选择一个有效来源','Select at least one valid source'),
    groupLimit:t('显示条数为 1–50','Show 1–50 items'),
    range:t('请检查数值与小时数（0–8760）','Check value and hours (0–8760)'),
    route:t('检查路由名与来源，名称不能重复或使用「全部」「其他」','Check sources and names. Avoid duplicates, All and Other.'),
    emptyRoute:t('为路由选择指定来源或填写关键词','Choose a specific source or add terms'),
    terms:t('每栏最多 12 个词','Up to 12 terms per field')
  })[code]||t('请检查分组配置','Check group settings');
  function draft(id,title,members=[]){
    return {id,title,members,routes:[],sort:'date',mode:'list',showSource:true,include:'',exclude:'',
      match:'any',field:'text',min:'',hours:0,limit:10,dedupe:'link',routing:'multi'};
  }
  return {normalize,merge,projector,message,maxRoutes,draft};
})();
