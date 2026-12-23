'use strict';

globalThis.GitData = (() => {
  const {day, validName, clean, keys, cacheLimits, usable} = GP;
  const issue = (code, until) => Object.assign(new Error(code), {code, until});
  const count = value => Math.max(0, Number(value) || 0);

  function searchRows(result) {
    if (!Array.isArray(result?.items)) throw issue('format');
    return result.items.filter(r => r && validName(r.full_name) && !r.private).map(r => ({
      fullName:r.full_name, description:clean(r.description,360), language:clean(r.language),
      stars:count(r.stargazers_count), forks:count(r.forks_count),
      topics:Array.isArray(r.topics) ? r.topics.slice(0,10).map(t => clean(t,40)) : []
    }));
  }
  function plain(html, length = 360) {
    return clean(html.replace(/<[^>]+>/g,' ').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi,
      (entity,dec,hex,name) => {
        if (name) return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[name] ?? entity;
        const cp = dec ? Number(dec) : parseInt(hex,16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }), length);
  }
  function numberIn(text) {
    const match = text.replace(/,/g,'').match(/([\d.]+)\s*([km])?/i);
    return match ? Math.round(count(match[1])*({k:1000,m:1000000}[match[2]?.toLowerCase()] || 1)) : 0;
  }
  function trendingRows(html) {
    const unique = new Map();
    for (const [block] of html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gi)) {
      const fullName = block.match(/<h[1-4]\b[^>]*>[\s\S]*?<a\b[^>]*\bhref=["'](?:https:\/\/github\.com)?\/([^"'?#]+)/i)?.[1];
      if (!fullName || !validName(fullName)) continue;
      const match = plain(block,block.length).match(/([\d.,]+\s*[km]?)\s+stars?\s+(today|this week|this month)/i);
      const stats = {};
      for (const [,key,body] of block.matchAll(/<a\b[^>]*href=["'][^"']*\/(stargazers|forks)\/?["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        stats[key] = numberIn(plain(body));
      }
      if (!stats.stargazers || stats.forks==null) continue;
      const description = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || '';
      const language = block.match(/itemprop=["']programmingLanguage["'][^>]*>([^<]*)/i)?.[1] || '';
      unique.set(fullName, {fullName,description:plain(description),language:plain(language),topics:[],
        stars:stats.stargazers,forks:stats.forks || 0,delta:match ? numberIn(match[1]) : null});
    }
    if (!unique.size) throw issue('format');
    return [...unique.values()].sort((a,b) => (b.delta || 0)-(a.delta || 0));
  }

  const cutoff = ms => day(GP.shift(ms,-29));
  function prune(history,ms) {
    const min=cutoff(ms), today=day(ms);
    for (const date of Object.keys(history)) if (date<min || date>today) delete history[date];
  }
  // A local day's closing counts and its immutable first observation.
  function record(history,rows,ms) {
    const bucket = history[day(ms)] ||= {};
    for (const {fullName,stars,forks} of rows) {
      const prev=bucket[fullName];
      bucket[fullName]=[stars,forks,prev?.[2] ?? stars,prev?.[3] ?? forks,ms];
    }
    prune(history,ms);
    return history;
  }
  function migrate(snapshots,now) {
    const history = {};
    for (const scope of Object.values(snapshots?.scopes || {})) {
      for (const [date,entry] of Object.entries(scope?.dates || {}).sort()) {
        if (!/^\d{4}-\d\d-\d\d$/.test(date) || date<cutoff(now) || date>day(now)) continue;
        const stamp=new Date(date+'T12:00:00').getTime();
        for (const sample of [entry.first,entry.last]) {
          if (!sample?.repos) continue;
          record(history, Object.entries(sample.repos).filter(([name,v]) => validName(name) && Array.isArray(v))
            .map(([fullName,v]) => ({fullName,stars:count(v[0]),forks:count(v[1])})),stamp);
        }
      }
    }
    return history;
  }
  function rank(rows,history,spec,ms,source,totals={}) {
    const today=day(ms);
    const dates=Object.keys(history).filter(d=>d<=today).sort();
    const pos=spec.metric==='stars'?0:1;
    const periods=['daily','weekly','monthly'].map(period=>{
      const start=GP.periodStart(period,ms);
      return {period,start:day(start),previous:day(GP.shift(start,-1))};
    });
    const items=rows.map(({delta:reported,...row},candidate)=>{
      const name=row.fullName;
      const observed=dates.filter(d=>history[d][name]);
      const series=observed.filter(d=>d<today).slice(-13).map(d=>history[d][name][pos]);
      const first=history[today]?.[name]?.[pos+2];
      if (!series.length && first!=null) series.push(first);
      series.push(row[spec.metric]);
      const growth={};
      for (const {period,start,previous} of periods) {
        let base=history[previous]?.[name];
        let partial=!base;
        // The monthly opening counters survive even when day 31 pushes the first day out.
        const last=totals[name];
        if (!base && period==='monthly' && last?.[3]===start) {
          base=last.slice(4,6);
          partial=last[6];
        }
        if (!base) {
          const d=observed.find(date=>date>=start);
          if (d) base=history[d][name].slice(2,4);
        }
        const stars=base ? row.stars-base[0] : null;
        const forks=base ? row.forks-base[1] : null;
        const upstream=source==='trending' && spec.period===period && !base && reported!=null;
        growth[period]={stars:upstream?reported:stars,forks,partial,upstream};
      }
      return {...row,series,growth,candidate};
    });
    return GP.project({ts:ms,items,source},spec,ms);
  }
  function updateTotals(totals,items,ts) {
    const start=day(GP.periodStart('monthly',ts));
    for (const r of items) {
      const m=r.growth.monthly;
      totals[r.fullName]=[r.stars,r.forks,ts,start,
        m.upstream?r.stars:r.stars-(m.stars ?? 0),r.forks-(m.forks ?? 0),m.partial];
    }
  }

  function retryTime(headers,now) {
    const after = headers.get('retry-after');
    const delay = Number(after)>0 ? now+Number(after)*1000 : Date.parse(after || '');
    const reset = Number(headers.get('x-ratelimit-reset'))*1000;
    const until = Math.max(delay || 0, headers.get('x-ratelimit-remaining')==='0' ? reset : 0);
    return until > now ? until : now+60000;
  }
  // Share one queue across candidate searches and timestamp reads in the background worker.
  function queue({storage,request,clock=Date.now,pause=ms=>new Promise(r=>setTimeout(r,ms)),gap=1000}) {
    const key=keys.budget+'.transport';
    let tail=Promise.resolve(),state;
    return (url,options={})=>{
      const address=new URL(url);
      if (address.origin!=='https://api.github.com') return request(url,options);
      const bucket=address.pathname.startsWith('/search/')?'search':address.pathname==='/graphql'?'graphql':'core';
      const job=tail.then(async()=>{
        const check=()=>{if (options.signal?.aborted) throw issue('timeout');};
        state ||= (await storage.get(key))[key] || {};
        if (state.until>clock()) throw issue('rate',state.until);
        if (state[bucket]>clock()) throw issue('rate',state[bucket]);
        check();
        const wait=(state.next||0)-clock();
        if (wait>0) await pause(wait);
        check();
        let response;
        try {
          response=await request(url,options);
          let secondary=false;
          if (response.status===403) {
            try {secondary=/secondary rate limit|rate limit exceeded|abuse detection/i.test((await response.clone().json()).message||'');}
            catch {}
          }
          const limited=response.status===429 || secondary || response.headers.has('retry-after') ||
            response.headers.get('x-ratelimit-remaining')==='0';
          if (limited) {
            const primary=response.headers.get('x-ratelimit-remaining')==='0' && !secondary;
            let until=retryTime(response.headers,clock());
            if (primary) state[bucket]=until;
            else {
              state.strikes=Math.min(7,(state.strikes||0)+1);
              until=Math.max(until,clock()+Math.min(3600000,60000*2**(state.strikes-1)));
              state.until=until;
            }
            if (!response.ok) throw issue('rate',until);
          } else if (response.ok) {
            state.strikes=0;
            delete state.until;
          }
          return response;
        } finally {
          state.next=clock()+gap;
          await storage.set({[key]:state}).catch(()=>{});
        }
      });
      tail=job.catch(()=>{});
      return job;
    };
  }
  function create({storage,request,clock=Date.now,timeout=7500}) {
    const pending = new Map();
    let serial = Promise.resolve();
    let budget;
    let history,totals,activeDay;
    let generation = 0;
    const lock = work => {
      const job = serial.then(work);
      serial = job.catch(() => {});
      return job;
    };
    const read = async key => (await storage.get(key))[key];
    const write = (key,value) => storage.set({[key]:value});
    async function reserve(host,token) {
      budget ||= await read(keys.budget) || {};
      const now = clock();
      if (budget[host] > now) throw issue('rate',budget[host]);
      if (host !== 'api') return;
      if (budget.searchReset>now) {
        if (budget.searchLeft<=0) throw issue('rate',budget.searchReset);
        budget.searchLeft--;
      }
      const hits = (budget.hits || []).filter(t => now-t<60000);
      if (hits.length >= (token ? 28 : 8)) throw issue('rate',hits[0]+60050);
      budget.hits = [...hits,now];
      await write(keys.budget,budget).catch(() => {});
    }
    async function fetchOne(spec,token,trend) {
      const host = trend ? 'web' : 'api';
      const url = trend ? GP.trendingURL(spec) : GP.searchURL(spec);
      const headers = {Accept:trend ? 'text/html' : 'application/vnd.github+json'};
      if (trend) headers['Accept-Language'] = 'en-US,en;q=0.9';
      else if (token) headers.Authorization = 'Bearer '+token;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(),trend ? Math.min(timeout,4500) : timeout);
      try {
        const response = await request(url,{headers,signal:controller.signal,credentials:'omit',redirect:'error',
          cache:'no-store',referrerPolicy:'no-referrer'});
        const {status} = response;
        let limited = status === 429 || (status === 403 && (response.headers.has('retry-after') ||
          response.headers.get('x-ratelimit-remaining') === '0'));
        if (status===403 && !limited) {
          let error;
          try { error=await response.json(); } catch {}
          limited=/secondary rate limit|rate limit exceeded|abuse detection/i.test(error?.message||'');
        }
        if (!trend && response.headers.has('x-ratelimit-remaining')) {
          const left=Number(response.headers.get('x-ratelimit-remaining'));
          const reset=Number(response.headers.get('x-ratelimit-reset'))*1000;
          if (Number.isInteger(left) && left>=0 && reset>clock()) await lock(async()=>{
            budget.searchLeft=reset===budget.searchReset?Math.min(budget.searchLeft,left):left;
            budget.searchReset=reset;
            await write(keys.budget,budget).catch(()=>{});
          });
        }
        if (limited || response.headers.get('x-ratelimit-remaining') === '0') {
          const until = retryTime(response.headers,clock());
          await lock(async () => {
            budget[host] = until;
            await write(keys.budget,budget).catch(() => {});
          });
          if (limited) throw issue('rate',until);
        }
        if (!response.ok) throw issue(({401:'auth',403:'denied',422:'query'})[status] ||
          (status >= 500 ? 'server' : 'http'));
        if (trend) return {rows:trendingRows(await response.text()),source:'trending',more:false};
        const json = await response.json();
        const rows = searchRows(json);
        return {rows,source:'search',partial:!!json.incomplete_results,

          more:spec.page*spec.pageSize < Number(json.total_count) &&
            (spec.page+1)*spec.pageSize <= 1000 && json.items.length === spec.pageSize};
      } catch (err) {
        if (controller.signal.aborted) throw issue('timeout');
        if (typeof err.code === 'string') throw err;
        throw issue(err instanceof SyntaxError ? 'format' : 'network');
      } finally { clearTimeout(timer); }
    }
    async function load(spec,token,trend,hasCache) {
      await lock(() => reserve(trend ? 'web' : 'api',token));
      try { return await fetchOne(spec,token,trend); }
      catch (e) {
        if (!trend && !hasCache && e.code === 'server') {
          await new Promise(resolve => setTimeout(resolve,300));
          await lock(() => reserve('api',token));
          return fetchOne(spec,token,false);
        }
        throw e;
      }
    }
    // Bound response storage separately from the daily archive. Old entries have no row count.
    async function recentResults(ts,add) {
      const previous=await read(keys.recent) || [];
      const recent=add?[add]:[],remove=[];
      let rows=add?.count||0;
      for (const item of previous) {
        if (typeof item?.key!=='string' || !item.key.startsWith(keys.cache) || item.key===add?.key) continue;
        const count=Number.isSafeInteger(item.count)&&item.count>=0?item.count:100;
        if (!usable(item,ts) || recent.length>=cacheLimits.groups || rows+count>cacheLimits.rows) {
          remove.push(item.key);
        } else {
          recent.push(item);
          rows+=count;
        }
      }
      if (remove.length) await storage.remove(remove);
      if (!add && recent.length!==previous.length) await write(keys.recent,recent);
      return recent;
    }
    // Only rewrite the archive on restart or rollover, never on every panel refresh.
    async function rotate(ts) {
      const today=day(ts);
      if (activeDay===today) return;
      await recentResults(ts);
      if (!history) {
        const saved=await storage.get([keys.history,keys.live,keys.totals,keys.snapshots]);
        history=saved[keys.history] || migrate(saved[keys.snapshots],ts);
        const live=saved[keys.live];
        if (live) history[live.date]=live.rows;
        totals=saved[keys.totals] || {};
        if (live?.date===today && saved[keys.totals]) {
          activeDay=today;
          return;
        }
        for (const d of Object.keys(history).sort()) {
          for (const [name,[stars,forks]] of Object.entries(history[d])) {
            if (!totals[name] || day(totals[name][2])<d)
              totals[name]=[stars,forks,new Date(d+'T12:00:00').getTime()];
          }
        }
      }
      prune(history,ts);
      const month=day(GP.periodStart('monthly',ts));
      for (const [name,sample] of Object.entries(totals)) {
        if (sample[3] && sample[3]!==month) totals[name]=sample.slice(0,3);
      }
      const archive={...history};
      delete archive[today];
      await storage.set({[keys.history]:archive,[keys.live]:{date:today,rows:history[today]||{}},
        [keys.totals]:totals});
      activeDay=today;
    }
    async function save(key,spec,payload,stamp) {
      if (stamp !== generation) throw issue('changed');
      const ts = clock();
      let failed=false;
      try { await rotate(ts); } catch { failed=true; }
      const result=rank(payload.rows,history||{},spec,ts,payload.source,totals);
      result.more=payload.more;
      result.warning=payload.warning || (payload.partial?'partial':'');
      result.until=payload.until;
      if (failed) return {...result,warning:'storage'};
      record(history,result.items,ts);
      updateTotals(totals,result.items,ts);
      try {
        // GP.project derives the displayed period, delta and sources when a cached row is read.
        const items=result.items.map(({change,delta,origins,...raw})=>raw);
        const recent=await recentResults(ts,{key,spec,ts,count:items.length});
        await storage.set({[key]:{...result,items},[keys.recent]:recent,[keys.live]:{date:activeDay,rows:history[activeDay]},
          [keys.totals]:totals});
      } catch {
        result.warning = 'storage';
      }
      return result;
    }
    async function run({key,spec,trending},force,stamp) {
      const data = await storage.get([key,keys.settings,keys.live]);
      const settings = GP.state(data).settings;
      const cached = usable(data[key],clock())?data[key]:null;
      if (!force && GP.fresh(cached,settings,clock())) return GP.project(cached,spec,clock(),data[keys.live]);
      try {
        let payload;
        if (trending) {
          const started=clock();
          try { payload = await load(spec,'',true,!!cached); }
          catch (e) {
            if (cached?.source === 'trending') throw e;
            // The overview may already have fetched the identical Search page in parallel.
            const search={...spec,period:'all'};
            const alt=await read(GP.plan(search).key);
            return query(search,force && !(alt?.ts>started));
          }
        }
        payload ||= await load(spec,settings.githubToken,false,!!cached);
        return await lock(() => save(key,spec,payload,stamp));
      } catch (e) {
        if (usable(cached,clock()) && stamp === generation)
          return {...cached,stale:true,warning:e.code,until:e.until};
        throw e;
      }
    }
    function query(input,force=false) {
      const p = GP.plan(input);
      if (!pending.has(p.key)) {
        const promise = run(p,force,generation).finally(() => {
          if (pending.get(p.key)===promise) pending.delete(p.key);
        });
        pending.set(p.key,promise);
      }
      return pending.get(p.key).then(result=>GP.project(result,p.spec,clock()));
    }
    async function snapshot(force=false) {
      const recent = await read(keys.recent) || [];
      const targets = recent.filter(r => r.spec.page === 1 && clock()-r.ts < 7*86400000)
        .slice(0,4)
        .sort((a,b) => a.ts-b.ts).slice(0,2);
      const outcomes = await Promise.allSettled((targets.length ? targets : [{spec:{}}])
        .map(r => query(r.spec,force)));
      const valid = outcomes.filter(r => r.status==='fulfilled' && !r.value.stale && r.value.warning!=='storage');
      if (!valid.length) throw outcomes[0].reason || issue(outcomes[0].value.warning);
      return {recorded:valid.reduce((n,r) => n+r.value.items.length,0),partial:valid.length<outcomes.length};
    }
    function clear(resetBudget=false) {
      return lock(async () => {
        generation++;
        pending.clear();
        const names=storage.getKeys?await storage.getKeys():Object.keys(await storage.get(null));
        const remove = names.filter(k => k.startsWith(keys.cache) || k.startsWith('gitpulse.cache.v2.'));
        if (resetBudget) { budget = {}; remove.push(keys.budget); }
        await storage.remove([...remove,keys.recent]);
      });
    }
    return {query,snapshot,clear,maintain:()=>lock(()=>rotate(clock()))};
  }
  return {create,queue,searchRows,trendingRows,record,migrate,rank,retryTime};
})();
