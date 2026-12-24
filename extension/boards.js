'use strict';

// Per-tab coordination only. Rendering and navigation stay with the page.
globalThis.GPBoards={create({storage,send,visible,periodFor,boardLimit,schedulePaint,state}) {
  const {keys,plan}=GP;
  const panels={},hot=new Map(),verified=new Map(),requests=GPRuntime.flights();
  let epoch=0;
  function requestFor(area,page=1) {
    const {settings,view,remote,words}=state();
    const wide=area==='apps'||area==='list';
    const rule=wide && settings.rules.find(r=>r.id===view[area+'Category']);
    const keyword=area==='watch' ? view.watchKeyword || words[0] : wide ? remote || rule?.query || '' : '';
    const size=area==='watch'?Math.min(100,settings.watchCount):area==='apps'?settings.pageSize:
      area==='top' && settings.topCount>50?100:50;
    return GP.boardPlan({area,count:area==='watch'?settings.watchCount:settings.topCount,terms:area==='watch'?words:undefined,
      selected:area==='watch'?view.watchKeyword:undefined,category:keyword ? 'all':view[area+'Category'],keyword,metric:view[area+'Metric'],
      period:periodFor(area),language:view[area+'Language'],pageSize:size,page});
  }
  function current(area,p) { return p.epoch===epoch && panels[area]===p && visible().includes(area); }
  function project(result,spec) {
    const {settings,live}=state();
    return GP.project(result,{...spec,strictGrowth:settings.strictGrowth,refreshMinutes:settings.refreshMinutes},Date.now(),live,verified);
  }
  function remember(key,result) {
    if (result.stale || result.warning==='storage') return;
    hot.delete(key);
    hot.set(key,result);
    if (hot.size>GP.cacheLimits.groups) hot.delete(hot.keys().next().value);
  }
  function invalidate() {
    hot.clear();
    verified.clear();
    requests.clear();
    for (const panel of Object.values(panels)) panel.checking=false;
    epoch++;
  }
  function request(key,spec,force,items) {
    if (!items && !force && spec.events && GP.fresh(hot.get(key),state().settings)) return Promise.resolve(hot.get(key));
    const version=epoch;
    return requests.run(key,async()=>{
      const result=await send(items?'additions':'query',{source:GP.sourceFor(spec),input:spec,force,items});
      if (version!==epoch) throw {code:'changed'};
      if (!items) remember(key,result);
      return result;
    });
  }
  // Paint the full candidate list immediately. Only complete timestamp counts override the fallback.
  async function verify(area,p,spec,rows,force) {
    const {settings}=state();
    if (p.source==='events') return;
    if (spec.period==='all' || !rows?.length || p.stale || p.provisional || GP.day(p.ts)!==GP.day(Date.now())) return;
    const prefix=spec.period+':';
    const candidates=GP.candidates(rows,spec,settings);
    const items=(area==='watch'?candidates.slice(0,settings.watchCount):candidates)
      .map(({fullName,stars,forks,candidate})=>({fullName,stars,forks,candidate}));
    if (!items.length || (!force && items.every(r=>GP.fresh(verified.get(prefix+r.fullName),settings)))) return;
    const version=epoch,now=Date.now();
    const key='verify:'+prefix+JSON.stringify(items.map(r=>r.fullName));
    p.checking=true;
    let result;
    try {
      result=await request(key,spec,force,items);
      if (!Number.isFinite(result?.ts) || !Array.isArray(result.items)) throw {code:'format'};
    } catch (err) {
      result={items:[],ts:now,warning:err.code,until:err.until};
    }
    if (version!==epoch || !current(area,p)) return;
    p.checking=false;
    if (GP.day(now)!==GP.day(Date.now())) return;
    const byName=new Map(result.items.filter(r=>GP.validName(r?.fullName)).map(r=>[r.fullName,r.counts]));
    for (const {fullName} of items) {
      const id=prefix+fullName;
      if (!force && verified.get(id)?.ts>result.ts) continue;
      verified.delete(id);
      const counts=byName.get(fullName);
      verified.set(id,{ts:result.ts,stars:counts?.stars,forks:counts?.forks});
    }
    while (verified.size>GP.cacheLimits.verified*3) verified.delete(verified.keys().next().value);
    p.checkWarning=result.warning?{code:result.warning,until:result.until}:null;
    const names=new Set(items.map(r=>r.fullName));
    for (const id of visible()) {
      const panel=panels[id];
      if (id!==area && (panel?.loading || panel?.checking || periodFor(id)!==spec.period ||
          !panel?.items?.some(r=>names.has(r.fullName)))) continue;
      Object.assign(panel,project(panel,requestFor(id).spec));
      schedulePaint(id);
    }
  }
  // Fill only the requested board. Reuse the overview's Search page when Trending runs short.
  async function expandBoard(area,p,spec,first,force) {
    const {settings}=state();
    const limit=boardLimit(area);
    if (p.items.length>=limit || p.stale || p.provisional) return;
    const trend=first.source==='trending';
    if (!trend && !first.more) return;
    const size=trend?(limit>50?100:50):spec.pageSize;
    p.expanding=true;
    try {
      for (let page=trend?1:2;page*size<=1000 && p.items.length<limit;page++) {
        const batch=plan({...spec,period:'all',pageSize:size,page});
        const saved=hot.get(batch.key);
        const result=GP.fresh(saved,settings) && (!force || saved.ts>=p.started)?saved:
          await request(batch.key,batch.spec,force);
        if (!current(area,p)) return;
        if (result.stale || GP.day(result.ts)!==GP.day(p.ts)) {
          p.warning=result.warning || 'partial';
          p.until=result.until;
          break;
        }
        Object.assign(p,project(GP.overview(p,result,limit),spec));
        schedulePaint(area);
        if (!result.more || !result.items.length) break;
      }
    } catch (err) {
      p.warning=err.code || 'partial';
      p.until=err.until;
    } finally {
      p.expanding=false;
      if (current(area,p)) schedulePaint(area);
    }
  }
  // OR applies to text terms in repository search. Advanced queries retain their own
  // qualifier scope. Never construct parentheses, which repository search treats literally.
  async function loadKeywords(spec,force,changing) {
    const {settings,words}=state();
    const limit=settings.watchCount;
    let batches=GP.watchQueries(words,spec);
    const key=JSON.stringify(batches.map(b=>b.key));
    const previous=panels.watch;
    const p=panels.watch={epoch,key,loading:true,items:[]};
    const active=()=>current('watch',p);
    const results=new Map();
    let failure;
    function paint() {
      const merged=GP.mergeWatch([...results.values()].filter(Boolean));
      if (merged) {
        Object.assign(p,project(merged,spec));
        if (failure) {p.warning=failure.code||'partial';p.until=failure.until;}
      } else if (failure) {
        p.error=failure;
        p.stale=!!p.items.length;
      }
      schedulePaint('watch');
    }
    if (previous?.key===key && previous.ts) Object.assign(p,project(previous,spec),
      {loading:true,error:null,checking:false,checkWarning:null});
    try {
      while (batches.length && active()) {
        const missing=[];
        for (const b of batches) {
          const saved=hot.get(b.key);
          if (GP.usable(saved)) results.set(b.key,saved);
          else {results.set(b.key,null);missing.push(b.key);}
        }
        if (missing.length) {
          const stored=await storage.get(missing);
          if (!active()) return;
          for (const id of missing) if (GP.usable(stored[id])) {
            remember(id,stored[id]);
            results.set(id,stored[id]);
          }
        }
        const pending=batches.filter(b=>force || !GP.fresh(results.get(b.key),settings));
        if (pending.length && [...results.values()].some(Boolean)) paint();
        if (pending.length && changing && !force) await new Promise(resolve=>setTimeout(resolve,80));
        const fetchNext=async()=>{
          while (pending.length && active() && failure?.code!=='rate') {
            const b=pending.shift();
            try {
              const result=await request(b.key,b.spec,force);
              results.set(b.key,result);
              if (result.warning==='rate') failure={code:'rate',until:result.until};
            } catch (err) {
              if (err.code==='query' && b.terms?.length>1) {
                results.delete(b.key);
                const split=b.terms.map(keyword=>({...plan({...b.spec,keyword}),terms:[keyword]}));
                batches=batches.flatMap(group=>group===b?split:[group]);
                for (const group of split) {
                  const saved=hot.get(group.key);
                  if (!force && GP.fresh(saved,settings)) results.set(group.key,saved);
                  else pending.push(group);
                }
              } else if (failure?.code!=='rate') failure=err;
            }
            if (active() && !p.items.length && results.get(b.key)) paint();
          }
        };
        if (pending.length) await Promise.all(Array.from({length:Math.min(3,pending.length)},fetchNext));
        if (!active()) return;
        paint();
        if (failure || p.warning || p.items.length>=limit) break;
        batches=batches.filter(b=>{
          const r=results.get(b.key);
          return r?.more && !r.stale && r.items.length && (b.spec.page+1)*spec.pageSize<=1000;
        }).map(b=>({...plan({...b.spec,page:b.spec.page+1}),terms:b.terms}));
      }
    } catch (err) { p.error=err; }
    finally {
      p.loading=false;
      if (active()) {
        if (!p.error) verify('watch',p,spec,p.items,force);
        schedulePaint('watch');
      }
    }
  }
  async function load(area,force=false,more=false,changing=false) {
    const {settings,view,words}=state();
    if (area==='watch' && !words.length) { panels.watch={items:[]};return; }
    const prior=panels[area];
    const page=more ? prior.page+1 : 1;
    const {key,spec,trending}=requestFor(area,page);
    if (area==='watch' && !view.watchKeyword && !spec.events) return loadKeywords(spec,force,changing);
    const memory=GP.usable(hot.get(key))?hot.get(key):null;
    const reuse=more || prior?.key===key;
    const p=panels[area]={...(reuse ? prior : {}),epoch,key,loading:true,error:null,provisional:false,checking:false,checkWarning:null};
    p.started=Date.now();
    p.expanding=false;
    const mini=area==='top'||area==='watch';
    const fill=area==='list' && trending && plan({...spec,period:'all',pageSize:settings.topCount>50?100:50});
    let extra=fill && hot.get(fill.key),primary,pageRows;
    p.filling=!!fill && (force || !GP.fresh(extra,settings));
    p.fillError=false;
    function apply(result) {
      primary=result;
      if (area==='list') result=GP.overview(result,extra);
      if (mini) result=GP.overview(result,null,boardLimit(area));
      pageRows=result.items;
      const items=more ? [...new Map([...prior.items,...result.items].map(r=>[r.fullName,r])).values()] : result.items;
      Object.assign(p,project({...result,items},spec),{key,page,stale:!!result.stale,provisional:false});
    }
    function finish() {
      if (mini && primary) expandBoard(area,p,spec,primary,force);
      verify(area,p,spec,pageRows,force);
    }
    async function supplement() {
      if (changing && !force) await new Promise(resolve=>setTimeout(resolve,80));
      if (!current(area,p)) return;
      try {
        const result=await request(fill.key,fill.spec,force);
        if (!current(area,p)) return;
        p.fillError=!!result.stale;
        if (!result.stale) extra=result;
        if (primary?.source==='trending' && !p.loading) {
          apply(primary);
        }
      } catch {
        p.fillError=true;
      } finally {
        p.filling=false;
        if (current(area,p) && !p.loading) schedulePaint(area);
      }
    }
    if (p.filling) supplement();
    if (!more && memory) {
      apply(memory);
      if (!force && GP.fresh(memory,settings)) {
        p.loading=false;
        finish();
        return;
      }
    } else if (!more && reuse && prior?.ts) {
      apply(prior);
      Object.assign(p,{loading:true,error:null});
    } else if (changing && prior?.ts && spec.period!=='all' && GP.fresh(prior,settings) &&
      prior.items.some(r=>r.growth?.[spec.period]?.[spec.metric]!=null) &&
      ['daily','weekly','monthly'].some(period=>plan({...spec,period}).key===prior.key)) {
      // A new Trending window needs its own candidates. Re-rank today's observed set while waiting.
      apply({items:prior.items,ts:prior.ts,more:false,source:prior.source});
      p.provisional=true;
    }
    try {
      // Event views are projections of one worker-owned snapshot, never stored under this view key.
      const saved=!more && !memory && !spec.events && (await storage.get(key))[key];
      if (!current(area,p)) return;
      if (GP.usable(saved)) {
        remember(key,saved);
        apply(saved);
        if (!force && GP.fresh(saved,settings)) return;
        schedulePaint(area);
      }
      if (changing && !force) {
        await new Promise(resolve=>setTimeout(resolve,80));
        if (!current(area,p)) return;
      }
      const result=await request(key,spec,force);
      if (current(area,p)) apply(result);
    } catch (err) {
      p.error=err;
      p.stale=!!p.items?.length;
      p.provisional=false;
    } finally {
      p.loading=false;
      if (current(area,p)) {
        if (!p.error) finish();
        schedulePaint(area);
      }
    }
  }
  function cacheChanged(changes) {
    for (const [key,{newValue}] of Object.entries(changes)) {
      if (!key.startsWith(keys.cache)) continue;
      if (!newValue) hot.delete(key);
      else {
        remember(key,newValue);
        for (const id of visible()) {
          const p=panels[id];
          if (!p?.loading && p?.key===key && p.page===1 && p.ts<newValue.ts) {
            load(id);
            schedulePaint(id);
          }
        }
      }
    }
  }
  function eventMeta() {
    const entries=[panels.top,panels.watch,...hot.values()].filter(p=>p?.eventMeta);
    return entries.sort((a,b)=>(Date.parse(b.eventMeta.generatedAt)||b.ts)-(Date.parse(a.eventMeta.generatedAt)||a.ts))[0]?.eventMeta;
  }
  return {panels,load,project,requestFor,invalidate,cacheChanged,eventMeta};
}};
