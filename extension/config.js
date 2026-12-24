'use strict';

globalThis.GPConfig = (() => {
  const keys = {
    settings: 'gitpulse.settings.v2', view: 'gitpulse.view.v2',
    workspace: 'gitpulse.workspace.v1', feeds:'gitpulse.feeds.v1', groups:'devdeck.groups.v1',
    favorites: 'gitpulse.favorites.v2', watch: 'gitpulse.watch.v2',
    folders: 'gitpulse.folders.v3', snapshots: 'gitpulse.snapshots.v2',
    cache: 'gitpulse.results.v4.', history: 'gitpulse.history.v3',
    live: 'gitpulse.today.v4', totals: 'gitpulse.totals.v4',
    budget: 'gitpulse.budget.v3', recent: 'gitpulse.recent.v3'
  };
  const cacheLimits = {groups:12,rows:600,days:7,verified:300};
  const usable = (entry,ts=Date.now()) => Number.isFinite(entry?.ts) && !(entry.candidateFloor>0) && entry.ts<=ts && ts-entry.ts<cacheLimits.days*86400000;
  const topics = {all:'', android:'android-app', ios:'ios-app', web:'self-hosted',linux:'linux-app'};
  const languages = ['all','JavaScript','TypeScript','Python','Go','Rust','Java','C++','C#','C',
    'Swift','Kotlin','Dart','Shell','HTML','CSS','Vue','Svelte','PHP','Ruby','Objective-C',
    'Jupyter Notebook','Dockerfile','Lua','Scala','Elixir','Zig'];
  const days = {daily:1, weekly:7, monthly:30, all:0};
  const metrics = ['stars','forks'];
  const units = [1,60,1440];
  // Settings and forms share names, bounds, defaults and translated labels.
  const choices = [
    {name:'theme',title:['主题','Theme'],values:['auto','light','dark'],initial:'light',
      labels:[['跟随系统','System'],['浅色','Light'],['深色','Dark']]},
    {name:'uiLang',title:['界面语言','Interface language'],values:['zh-CN','en'],initial:'zh-CN',
      labels:[['简体中文','简体中文'],['English','English']]},
    {name:'density',title:['列表行距','Row spacing'],values:['compact','standard','roomy'],initial:'standard',view:true,
      labels:[['紧凑','Compact'],['标准','Standard'],['宽松','Roomy']]},
    {name:'defaultPeriod',title:['默认周期','Default period'],values:Object.keys(days),initial:'daily',ranking:true},
    {name:'defaultMetric',title:['默认排序指标','Default ranking'],values:metrics,initial:'stars',ranking:true}
  ];
  const counts = [
    {name:'topCount',title:['热门榜单抓取量','Top results'],max:1000,initial:10,legacy:'rankingSize'},
    {name:'watchCount',title:['关键词抓取量','Keyword results'],max:1000,initial:10,legacy:'rankingSize'},
    {name:'overviewSize',title:['总览每页数量','Overview per page'],max:50,initial:20},
    {name:'pageSize',title:['应用每页数量','Apps per page'],max:100,initial:30}
  ];
  const timers = [
    {enabled:'autoRefresh',name:'refreshMinutes',title:['前台刷新','Dashboard refresh'],initial:10},
    {enabled:'backgroundEnabled',name:'snapshotMinutes',title:['后台采集','Snapshots'],initial:240}
  ];
  const fields={choices,counts,timers};
  const defaults={rules:[],githubToken:'',strictGrowth:false};
  for (const field of [...choices,...counts,...timers]) {
    if (!field.view) defaults[field.name]=field.initial;
    if (field.enabled) defaults[field.enabled]=true;
  }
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
  function normalize(raw={}) {
    const settings={
      rules:appRules(raw.rules),
      rankingSize:pick([5,10,15],Number(raw.rankingSize),10),
      strictGrowth:raw.strictGrowth===true,
      githubToken:String(raw.githubToken||'').trim().slice(0,255)
    };
    for (const {name,values,initial,view} of choices) {
      if (!view) settings[name]=pick(values,raw[name],initial);
    }
    for (const {name,initial,max,legacy} of counts) {
      settings[name]=boardCount(raw[name],max) ?? (legacy && boardCount(raw[legacy],max)) ?? initial;
    }
    for (const {enabled,name,initial} of timers) {
      const background=enabled==='backgroundEnabled';
      settings[enabled]=typeof raw[enabled]==='boolean'?raw[enabled]:!background || Number(raw.snapshotHours)!==0;
      const minutes=interval(raw[name]) ?? (background?interval(raw.snapshotHours,60):null) ?? initial;
      const unit=Number(raw[name+'Unit']);
      settings[name]=minutes;
      settings[name+'Unit']=units.includes(unit) && String(minutes/unit).length<=10 ?
        unit : minutes%1440===0?1440:minutes%60===0?60:1;
    }
    return settings;
  }
  function state(data) {
    const settings=normalize(data[keys.settings] || {});
    const ids=categoryIds(settings.rules);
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
      density: pick(choices.find(field=>field.name==='density').values,old.density,old.dense===false?'roomy':'standard'),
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

  return {keys,defaults,fields,normalize,cacheLimits,usable,topics,languages,days,metrics,categories,appRules,
    categoryIds,validName,clean,state,units,interval,boardCount,pick,unique,list};
})();
