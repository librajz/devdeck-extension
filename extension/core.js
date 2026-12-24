'use strict';

globalThis.GP = (() => {
  const keys = {
    settings: 'gitpulse.settings.v2', view: 'gitpulse.view.v2',
    favorites: 'gitpulse.favorites.v2', watch: 'gitpulse.watch.v2',
    folders: 'gitpulse.folders.v3', snapshots: 'gitpulse.snapshots.v2',
    cache: 'gitpulse.results.v4.', history: 'gitpulse.history.v3',
    live: 'gitpulse.today.v4', totals: 'gitpulse.totals.v4',
    budget: 'gitpulse.budget.v3', recent: 'gitpulse.recent.v3'
  };
  const cacheLimits = {groups:12,rows:600,days:7,verified:300};
  const usable = (entry,ts=Date.now()) => Number.isFinite(entry?.ts) && !(entry.candidateFloor>0) && entry.ts<=ts && ts-entry.ts<cacheLimits.days*86400000;
  const defaults = {
    theme: 'light', uiLang: 'zh-CN', defaultMetric: 'stars', defaultPeriod: 'daily',
    rules:[], refreshMinutes: 10,
    pageSize: 30, overviewSize: 20, githubToken: '',
    topCount: 10, watchCount: 10, snapshotMinutes: 240, backgroundEnabled:true, autoRefresh: true, strictGrowth: false
  };
  const topics = {all:'', android:'android-app', ios:'ios-app', web:'self-hosted',linux:'linux-app'};
  const languages = ['all','JavaScript','TypeScript','Python','Go','Rust','Java','C++','C#','C',
    'Swift','Kotlin','Dart','Shell','HTML','CSS','Vue','Svelte','PHP','Ruby','Objective-C',
    'Jupyter Notebook','Dockerfile','Lua','Scala','Elixir','Zig'];
  const days = {daily:1, weekly:7, monthly:30, all:0};
  const metrics = ['stars','forks'];
  const units = [1,60,1440];
  function boardCount(value,max=1000) {
    return /^\d+$/.test(String(value)) && +value>=1 && +value<=max ? +value : null;
  }
  function interval(value,unit=1) {
    const number=String(value).trim();
    if (!/^\d+(?:\.\d+)?$/.test(number) || !units.includes(Number(unit))) return null;
    const minutes=Number(number)*Number(unit);
    const whole=Math.round(minutes);
    return whole>=1 && whole<=10080 && Math.abs(minutes-whole)<1e-8 ? whole : null;
  }
  const categories = Object.keys(topics);
  const validName = name => typeof name === 'string' && /^[a-z0-9][a-z0-9-]*\/[\w.-]+$/i.test(name) &&
    !['.', '..'].includes(name.split('/')[1]);
  const clean = (s, length = 80) => String(s ?? '').trim().replace(/\s+/g,' ').slice(0,length);
  const pick = (arr, value, fallback = arr[0]) => arr.includes(value) ? value : fallback;
  const unique = values => [...new Map(values.filter(Boolean).map(v => [v.toLowerCase(),v])).values()];
  const list = value => Array.isArray(value) ? value : [];
  function appRules(rows) {
    const ids=new Set(),names=new Set([...categories,'全部']);
    const rules=[];
    for (const row of list(rows)) {
      const id=row?.id,name=clean(row?.name,24),query=clean(row?.query);
      if (typeof id!=='string' || !/^rule-[a-z0-9-]{1,48}$/.test(id) || !name || !query ||
          ids.has(id) || names.has(name.toLowerCase()) || /\bis:(private|internal)\b/i.test(query)) continue;
      ids.add(id);names.add(name.toLowerCase());
      rules.push({id,name,query});
    }
    return rules;
  }
  const categoryIds=rules=>[...categories,...rules.map(r=>r.id)];
  function state(data) {
    const raw = data[keys.settings] || {};
    const rules=appRules(raw.rules),ids=categoryIds(rules);
    const settings = {
      theme: pick(['light','dark','auto'],raw.theme),
      uiLang: pick(['zh-CN','en'],raw.uiLang),
      defaultPeriod: pick(Object.keys(days),raw.defaultPeriod),
      defaultMetric: pick(metrics,raw.defaultMetric),
      rules,
      refreshMinutes: interval(raw.refreshMinutes) ?? defaults.refreshMinutes,
      pageSize: boardCount(raw.pageSize,100) ?? defaults.pageSize,
      overviewSize: boardCount(raw.overviewSize,50) ?? defaults.overviewSize,
      topCount: boardCount(raw.topCount) ?? boardCount(raw.rankingSize) ?? defaults.topCount,
      watchCount: boardCount(raw.watchCount) ?? boardCount(raw.rankingSize) ?? defaults.watchCount,
      rankingSize: pick([5,10,15],Number(raw.rankingSize),10),
      snapshotMinutes: interval(raw.snapshotMinutes) ?? interval(raw.snapshotHours,60) ?? defaults.snapshotMinutes,
      backgroundEnabled: typeof raw.backgroundEnabled==='boolean' ? raw.backgroundEnabled : Number(raw.snapshotHours)!==0,
      autoRefresh: raw.autoRefresh !== false,
      strictGrowth: raw.strictGrowth === true,
      githubToken: String(raw.githubToken || '').trim().slice(0,255)
    };
    for (const key of ['refreshMinutes','snapshotMinutes']) {
      const unit=Number(raw[key+'Unit']);
      const minutes=settings[key];
      settings[key+'Unit']=units.includes(unit) && String(minutes/unit).length<=10 ?
        unit : minutes%1440===0?1440:minutes%60===0?60:1;
    }
    const words = unique(list(data[keys.watch] ?? ['AI','agent','rag','llm']).map(w => clean(w))).slice(0,12);
    const favorites = list(data[keys.favorites]).filter(r => r && validName(r.fullName))
      .map(r => ({...r,category:clean(r.category,40) || '未分类'}));
    const folders = unique([...list(data[keys.folders]).map(s => clean(s,40)),
      ...favorites.map(r => r.category).filter(name=>name!=='未分类')]);
    const old = data[keys.view] || {};
    const nav = old.nav==='watch' && old.watchTab==='favorites' ? 'favorites' : old.nav;
    const view = {
      nav: pick(['overview','apps','favorites'],nav),
      collapsed: old.collapsed === true,
      density: pick(['standard','compact','roomy'],old.density,old.dense===false?'roomy':'standard'),
      overviewPeriod: pick(Object.keys(days),old.overviewPeriod ?? old.topPeriod,settings.defaultPeriod),
      watchKeyword: '',
      listCategory: pick(ids,old.listCategory),
      appsCategory: pick(ids.slice(1),old.appsCategory),
      favoriteCategory: pick(folders,old.favoriteCategory,'all')
    };
    for (const area of ['list','apps','watch','top']) {
      view[area+'Metric'] = pick(metrics,old[area+'Metric'],settings.defaultMetric);
      if (area==='apps') view.appsPeriod = pick(Object.keys(days),old.appsPeriod,settings.defaultPeriod);
      view[area+'Language'] = area==='apps'||area==='list' ? pick(languages,old[area+'Language']) : 'all';
    }
    return {settings,words,folders,favorites,view};
  }

  function plan(input) {
    const metric = pick(metrics,input.metric);
    const period = pick(Object.keys(days),input.period);
    const language = pick(languages,input.language);
    const category = pick(categories,input.category);
    const keyword = clean(input.keyword,256);
    const pageSize = Math.min(100,boardCount(input.pageSize) ?? defaults.pageSize);
    const page = Math.min(Math.floor(1000/pageSize),Math.max(1,Math.trunc(input.page)||1));
    const spec = {metric,period,language,category,keyword,pageSize,page};
    const trending = page === 1 && !keyword && category === 'all' && metric === 'stars' && period !== 'all';
    if (trending) spec.pageSize=50;
    const key = keys.cache + JSON.stringify(trending ? spec : {...spec,period:'all'});
    return {spec,key,trending};
  }
  function boardPlan(input) {
    const p=plan(input);
    if(input.area==='watch' && p.spec.period!=='all' && Array.isArray(input.terms) && input.terms.length){
      p.spec={...p.spec,keyword:'',events:true,terms:unique(input.terms.map(w=>clean(w,80))).slice(0,12),
        selected:clean(input.selected,80),limit:boardCount(input.count)||10};
      p.key='gitpulse.event-watch.v1.'+JSON.stringify(p.spec);
      p.trending=false;
      return p;
    }
    if (['top','list'].includes(input.area) && p.spec.period!=='all' && !p.spec.keyword &&
        p.spec.category==='all' && p.spec.language==='all') {
      p.spec={...p.spec,pageSize:50,events:true,limit:Math.max(50,boardCount(input.count) || 10)};
      p.key='gitpulse.event-board.v1.'+JSON.stringify(p.spec);
      p.trending=false;
    }
    return p;
  }
  function searchURL(spec) {
    const {keyword,category,metric,language,page,pageSize} = spec;
    const terms = [];
    if (keyword) {
      if (/\b[a-z-]+:/i.test(keyword)) terms.push(keyword);
      else terms.push(keyword.replace(/"/g,'').trim(), 'in:name,description,topics');
    } else if (topics[category]) terms.push('topic:'+topics[category]);

    if (!/\barchived:/i.test(keyword)) terms.push('archived:false');
    if (!/\bis:(?:public|private|internal)/i.test(keyword)) terms.push('is:public');
    if (language !== 'all' && !/\blanguage:/i.test(keyword)) terms.push('language:"'+language+'"');

    const url = new URL('https://api.github.com/search/repositories');
    url.search = new URLSearchParams({q:terms.join(' '),sort:metric,order:'desc',per_page:pageSize,page});
    return url.href;
  }
  function watchQueries(words,spec) {
    const singles=[],simple=[];
    for (const word of unique(list(words).map(w=>clean(w))).slice(0,12)) {
      if (/^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u.test(word) && !/^(AND|OR|NOT)$/i.test(word)) simple.push(word);
      else singles.push([word]);
    }
    simple.sort((a,b)=>a.toLowerCase().localeCompare(b.toLowerCase()));
    const groups=[];
    for (const word of simple) {
      const last=groups.at(-1);
      if (!last || last.length===6 || [...last,word].join(' OR ').length>256) groups.push([word]);
      else last.push(word);
    }
    return [...groups,...singles].map(terms=>({...plan({...spec,keyword:terms.join(' OR ')}),terms}));
  }
  function trendingURL({period,language}) {
    const slug = ({'C#':'csharp','Jupyter Notebook':'jupyter-notebook'})[language] || language.toLowerCase();
    return 'https://github.com/trending' + (language === 'all' ? '' : '/'+encodeURIComponent(slug)) + '?since='+period;
  }
  function day(ms) {
    const d = new Date(ms);
    return new Date(ms - d.getTimezoneOffset()*60000).toISOString().slice(0,10);
  }
  function shift(ms,offset) {
    const d=new Date(ms);
    d.setDate(d.getDate()+offset);
    return d.getTime();
  }
  function periodStart(period,ms) {
    const d=new Date(ms);
    d.setHours(0,0,0,0);
    if (period==='weekly') d.setDate(d.getDate()-(d.getDay()+6)%7);
    if (period==='monthly') d.setDate(1);
    return d.getTime();
  }
  function fresh(result,settings,now=Date.now()) {
    if (!usable(result,now) || result.stale) return false;
    const sameDay=result?.source==='events'?result.eventDate===new Date(now+8*3600000).toISOString().slice(0,10):day(result?.ts)===day(now);
    return sameDay &&
      now>=result.ts && now-result.ts<settings.refreshMinutes*60000;
  }
  function candidates(items,spec,settings) {
    const ordered=items.filter(r=>validName(r.fullName)).sort((a,b)=>
      (a.candidate??Infinity)-(b.candidate??Infinity) || b[spec.metric]-a[spec.metric]);
    return ordered.slice(0,settings.githubToken?Math.min(50,settings.pageSize):settings.rankingSize);
  }
  // Interleave source ranks so the verification budget isn't spent on just the first keyword.
  // Keep the complete pool until after growth has been projected for the selected period.
  function mergeWatch(groups) {
    if (!groups.length) return null;
    const ts=Math.max(...groups.map(g=>g.ts));
    const current=groups.filter(g=>day(g.ts)===day(ts));
    const byName=new Map();
    for (const group of current) {
      for (const row of group.items) {
        const key=row.fullName.toLowerCase(),previous=byName.get(key);
        const candidate=Math.min(previous?.candidate??Infinity,row.candidate??Infinity);
        const latest=previous?.observedAt>=group.ts ? previous : {...row,observedAt:group.ts};
        byName.set(key,{...latest,candidate});
      }
    }
    const items=[...byName.values()].sort((a,b)=>a.candidate-b.candidate);
    items.forEach((r,i)=>r.candidate=i);
    const issue=groups.find(g=>g.warning || g.stale);
    return {items,source:'search',ts:Math.min(...current.map(g=>g.ts)),
      stale:current.every(g=>g.stale),until:issue?.until,
      warning:issue?.warning || (issue || current.length<groups.length?'partial':'')};
  }
  // Pick a stable sample before applying the current period's ranking. Search and Trending
  // have separate caches and can contain the same repository with different capitalization.
  function overview(primary,extra,limit=50) {
    const supplement=extra?.source==='search' &&
      day(extra.ts)===day(primary.ts) && !extra.stale;
    const seen=new Set(),items=[];
    let mixed=false;
    for (const group of supplement?[primary,extra]:[primary]) {
      const sourceOrder=group.items.slice().sort((a,b)=>a.candidate-b.candidate);
      for (const r of sourceOrder) {
        const name=r.fullName.toLowerCase();
        if (seen.has(name)) continue;
        seen.add(name);
        if (group===extra) mixed=true;
        items.push({...r,candidate:items.length,observedAt:r.observedAt??group.ts});
        if (items.length===limit) break;
      }
      if (items.length===limit) break;
    }
    return {...primary,items,more:false,source:mixed && primary.source!=='search'?'mixed':primary.source,
      ts:mixed?Math.min(extra.ts,primary.ts):primary.ts,warning:primary.warning || (mixed?extra.warning:'')};
  }
  // Search results have the same candidate set across periods. Project without mutating the cache.
  function withLatest(row,sample,ts,metric) {
    if (!sample || !(sample[4]>(row.observedAt ?? ts))) return row;
    const [stars,forks,firstStars,firstForks,observedAt]=sample;
    const growth={};
    for (const [period,c] of Object.entries(row.growth || {})) {
      growth[period]={...c,upstream:false,
        stars:c.upstream || c.stars==null?stars-firstStars:c.stars+stars-row.stars,
        forks:c.forks==null?forks-firstForks:c.forks+forks-row.forks};
    }
    const series=row.series?.slice() || [];
    if (series.length>1) series.pop();
    series.push(metric==='stars'?stars:forks);
    return {...row,stars,forks,observedAt,growth,series};
  }
  function project(result,{period,metric,strictGrowth,refreshMinutes=defaults.refreshMinutes},now=Date.now(),live,verified) {
    const all=period==='all';
    const events=result.source==='events';
    const current=events?result.eventDate===new Date(now+8*3600000).toISOString().slice(0,10):day(result.ts)===day(now);
    const samples=!events && !result.direct && current && live?.date===day(now) ? live.rows : null;
    const items=result.items.map(row=>{
      const r=withLatest(row,samples?.[row.fullName],result.ts,metric);
      const raw=!all && current ? r.growth?.[period] : null;
      let change=strictGrowth && raw?.partial?null:raw;
      const origins={};
      // Keep measured additions separate. Live samples must update only the net-change fallback.
      const checked=!events && !all && !result.direct && current && verified?.get(period+':'+r.fullName);
      const usable=fresh(checked,{refreshMinutes},now);
      for (const key of metrics) {
        const n=usable ? checked[key] : null;
        if (Number.isSafeInteger(n) && n>=0) {
          change={...change,[key]:n};
          origins[key]='github';
        } else if (change?.[key]!=null) {
          origins[key]=events?(raw.partial?'event-partial':'events'):result.direct?'github':key==='stars' && raw.upstream?'trending':raw.partial?'partial':'snapshot';
        }
      }
      const delta=change?.[metric] ?? null;
      return {...r,change,delta,origins};
    });
    const value=r=>all?r[metric]:(r.delta ?? -Infinity);
    items.sort((a,b)=>value(b)-value(a) || a.fullName.localeCompare(b.fullName));
    const basis=all?'all':items.some(r=>r.delta!=null)?'snapshot':'waiting';
    return {...result,items,basis};
  }
  function matches(repo,text) {
    return !text || [repo.fullName,repo.description,repo.language,repo.category,...list(repo.topics)]
      .join(' ').toLowerCase().includes(text.toLowerCase().trim());
  }
  function categoryOf(repo) {
    const labels = [repo.fullName,...list(repo.topics),repo.language,repo.description].join(' ').toLowerCase();
    if (/\b(android|kotlin)\b/.test(labels)) return 'android';
    if (/\b(ios|swift|macos)\b/.test(labels)) return 'ios';
    if (/\b(ai|llm|machine-learning|gpt|agents?|rag|deep-learning|inference|transformers|pytorch|tensorflow)\b|openai|langchain|deepseek|huggingface|ollama|vllm/.test(labels)) return 'ai';
    if (/\b(linux|ubuntu|debian)\b/.test(labels)) return 'linux';
    if (/\b(web|react|angular|vue|javascript|typescript|css|html|next.js|svelte|self-hosted)\b/.test(labels)) return 'web';
    return 'tools';
  }
  return {keys,defaults,cacheLimits,usable,topics,languages,days,metrics,categories,appRules,categoryIds,validName,clean,state,plan,boardPlan,
    searchURL,watchQueries,trendingURL,day,shift,periodStart,fresh,candidates,overview,mergeWatch,project,matches,categoryOf,units,interval,boardCount};
})();
