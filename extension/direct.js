'use strict';

// Read creation timestamps only. Never infer additions from a difference of cached totals.
globalThis.GitDirect=(()=>{
  const periods=['daily','weekly','monthly'];
  const cacheKey='gitpulse.additions.v1';
  const limitKey='gitpulse.additions.limit.v1';
  const problem=(code,until)=>Object.assign(new Error(code),{code,until});

  function scanFor(row,metric,now) {
    const stars=metric==='stars';
    return {name:row.fullName,metric,stars,knownStars:row.stars,page:stars?Math.max(1,Math.ceil(row.stars/100)):1,
      counts:{daily:0,weekly:0,monthly:0},complete:{},oldest:Infinity,now,round:0};
  }
  // Pages arrive newest first. A period is complete only after crossing its boundary or reaching the end.
  function consume(scan,times,more) {
    if (!Array.isArray(times) || (!times.length && more)) throw problem('format');
    const stamps=times.map(value=>Date.parse(value));
    let previous=scan.oldest;
    for (const stamp of stamps) {
      if (!Number.isFinite(stamp) || stamp>previous) throw problem('format');
      previous=stamp;
    }
    scan.oldest=previous;
    for (const period of periods) {
      const start=GP.periodStart(period,scan.now);
      scan.counts[period]+=stamps.filter(ms=>ms>=start && ms<=scan.now).length;
      if (!more || previous<start) scan.complete[period]=scan.counts[period];
    }
    scan.round++;
  }
  // Public forks are ordered newest first. For long months locate the page containing
  // midnight, without downloading all preceding full pages. Reject inconsistent bounds.
  function forkPage(s,body,links,period) {
    const times=body.map(r=>r.created_at);
    const next=/rel="next"/.test(links);
    const last=Number(links.match(/<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/)?.[1]);
    if (!s.bounds) {
      consume(s,times,next || body.length===100);
      if (period==='monthly' && s.page===1 && s.complete.monthly==null && next &&
          last>6 && body.length===100 && s.oldest<=s.now) {
        s.bounds={near:1,far:last+1,last,before:s.oldest,after:-Infinity,excluded:100-s.counts.monthly};
        s.page=Math.min(8,last);
      } else s.page++;
      return;
    }
    const b=s.bounds;
    const stamps=times.map(value=>Date.parse(value));
    if (!stamps.length || stamps.length>100 || (next && (last!==b.last || stamps.length!==100)) ||
        next!==(s.page<b.last) || stamps.at(-1)<b.after ||
        stamps.some((v,i)=>!Number.isFinite(v) || v>(i?stamps[i-1]:b.before))) throw problem('incomplete');
    s.round++;
    const start=GP.periodStart(period,s.now);
    const n=stamps.filter(ms=>ms>=start).length;
    if (n && (n<stamps.length || !next)) {
      s.complete.monthly=(s.page-1)*100+n-b.excluded;
      return;
    }
    if (n) { b.near=s.page;b.before=stamps.at(-1); }
    else { b.far=s.page;b.after=stamps[0]; }
    if (b.far===b.near+1) s.complete.monthly=b.near*100-b.excluded;
    else s.page=b.far===b.last+1 ? Math.min(b.near*2,b.last) : Math.floor((b.near+b.far)/2);
  }
  function graphQuery(scans) {
    const fields=scans.map((s,i)=>{
      const [owner,name]=s.name.split('/');
      const after=s.cursor?',after:'+JSON.stringify(s.cursor):'';
      const connection=s.stars?'stargazers':'forks';
      const order=s.stars?'STARRED_AT':'CREATED_AT';
      return 'r'+i+':repository(owner:'+JSON.stringify(owner)+',name:'+JSON.stringify(name)+'){'+
        'records:'+connection+'(first:100'+after+',orderBy:{field:'+order+',direction:DESC}){'+
        'pageInfo{hasNextPage endCursor} '+(s.stars?'edges{starredAt}':'nodes{createdAt}')+'}}';
    });
    return 'query GitPulseAdditions{'+fields.join(' ')+'}';
  }
  function create({storage,request,clock=Date.now,timeout=6200}) {
    const pending=new Map();
    const publicPages=new Map(),pageCache=new Map(),waiters=[];
    let active=0;
    let generation=0,serial=Promise.resolve();
    const lock=work=>{
      const job=serial.then(work);
      serial=job.catch(()=>{});
      return job;
    };
    let limits,starProbe;
    async function reserve(auth) {
      const now=clock();
      limits ||= (await storage.get(limitKey))[limitKey] || {};
      const key=auth?'graph':'public';
      const lane=limits[key] ||= {};
      if (lane.until>now) throw problem('rate',lane.until);
      lane.hits=(lane.hits || []).filter(ts=>now-ts<3600000);
      if (lane.hits.length>=(auth?240:44)) throw problem('rate',lane.hits[0]+3600000);
      lane.hits.push(now);
      await storage.set({[limitKey]:limits});
    }
    async function fetchPage(job,path,options) {
      const {token,deadline,version}=job;
      if (job.stop) throw job.stop;
      if (generation!==version) throw problem('changed');
      if (clock()>=deadline) throw problem('timeout');
      await lock(()=>reserve(!!token));
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),Math.min(timeout,Math.max(1,deadline-clock())));
      try {
        const res=await request('https://api.github.com'+path,{...options,signal:controller.signal,
          redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
        if (res.status===429 || res.headers.get('x-ratelimit-remaining')==='0' || res.headers.has('retry-after')) {
          const until=GitData.retryTime(res.headers,clock());
          await lock(async()=>{
            limits[token?'graph':'public'].until=until;
            await storage.set({[limitKey]:limits});
          });
          if (!res.ok) throw problem('rate',until);
        }
        if (!res.ok) throw problem(({401:'auth',403:'denied',422:'incomplete'})[res.status] || 'http');
        return {body:await res.json(),links:res.headers.get('link') || ''};
      } catch (err) {
        if (controller.signal.aborted) throw problem('timeout');
        if (typeof err.code==='string') throw err;
        throw problem(err instanceof SyntaxError?'format':'network');
      } finally {clearTimeout(timer);}
    }
    // A shared pool bounds all boards together and coalesces overlapping public reads.
    function publicPage(job,path,options) {
      const cached=pageCache.get(path);
      if (cached && clock()-cached.ts<5000) return Promise.resolve(cached.value);
      if (publicPages.has(path)) return publicPages.get(path);
      const task=(async()=>{
        if (active>=1) await new Promise(resolve=>waiters.push(resolve));
        else active++;
        try {
          const value=await fetchPage(job,path,options);
          if (job.version===generation) {
            pageCache.set(path,{ts:clock(),value});
            if (pageCache.size>16) pageCache.delete(pageCache.keys().next().value);
          }
          return value;
        }
        finally {
          if (waiters.length) waiters.shift()();
          else active--;
        }
      })().finally(()=>{if (publicPages.get(path)===task) publicPages.delete(path);});
      publicPages.set(path,task);
      return task;
    }
    async function readRest(job,s) {
      const path='/repos/'+s.name+(s.stars?'/stargazers?':'/forks?sort=newest&')+'per_page=100&page='+s.page;
      const {body,links}=await publicPage(job,path,{headers:{Accept:s.stars?'application/vnd.github.star+json':'application/vnd.github+json'}});
      if (!Array.isArray(body)) throw problem('format');
      if (s.stars) {
        // The REST star endpoint lists older pages first. Totals may have moved since Search.
        if (s.round===0 && /rel="next"/.test(links)) {
          const last=links.match(/<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/);
          if (!last || +last[1]<=s.page || s.adjusted) throw problem('incomplete');
          s.page=+last[1];s.adjusted=true;
          return readRest(job,s);
        }
        // Restricted stargazer lists can return an empty page even for a starred repository.
        if (!body.length && s.knownStars!==0) throw problem('incomplete');
        consume(s,body.map(r=>r.starred_at).reverse(),s.page>1);
        s.page--;
      } else {
        forkPage(s,body,links,job.period);
      }
    }
    // A public stargazer request may require authentication even when forks are public.
    // Share one capability check across boards, including after the worker restarts.
    async function rest(job,s) {
      if (!s.stars) return readRest(job,s);
      await lock(async()=>{limits ||= (await storage.get(limitKey))[limitKey] || {};});
      if (starProbe) await starProbe;
      if (limits.starLoginUntil>clock()) throw problem('denied');
      const first=!limits.starChecked;
      const read=readRest(job,s).then(()=>{
        limits.starChecked=true;
      }).catch(async error=>{
        if (error.code!=='auth') throw error;
        await lock(async()=>{
          limits.starLoginUntil=clock()+3600000;
          delete limits.starChecked;
          await storage.set({[limitKey]:limits});
        });
        throw problem('denied');
      });
      if (first) starProbe=read.catch(()=>{}).finally(()=>{starProbe=null;});
      return read;
    }
    async function graph(job,batch) {
      const {body}=await fetchPage(job,'/graphql',{method:'POST',headers:{
        Authorization:'Bearer '+job.token,'Content-Type':'application/json',Accept:'application/json'
      },body:JSON.stringify({query:graphQuery(batch)})});
      if (body?.errors?.some(e=>e.type==='RATE_LIMITED')) throw problem('rate',clock()+60000);
      for (const [i,s] of batch.entries()) {
        const record=body?.data?.['r'+i]?.records;
        try {
          if (!record?.pageInfo || body.errors?.some(e=>!e.path || e.path[0]==='r'+i)) throw problem('incomplete');
          const {hasNextPage,endCursor}=record.pageInfo;
          if (typeof hasNextPage!=='boolean' || (hasNextPage && (!endCursor || endCursor===s.cursor))) throw problem('format');
          if (s.stars && !s.round && !record.edges.length && s.knownStars!==0) throw problem('incomplete');
          consume(s,s.stars?record.edges.map(r=>r.starredAt):record.nodes.map(r=>r.createdAt),hasNextPage);
          s.cursor=endCursor;
        } catch {s.failed=true;}
      }
    }
    async function collect(job,scans) {
      const queue=[...scans];
      async function run() {
        while (queue.length && !job.stop) {
          const batch=queue.splice(0,job.token?12:1);
          try {
            if (job.token) await graph(job,batch);
            else await rest(job,batch[0]);
          } catch (error) {
            const restrictedStars=error.code==='denied' && !job.token && batch[0].stars;
            if (!restrictedStars && (['rate','auth','denied','network','changed'].includes(error.code) ||
                (error.code==='timeout' && (job.token || clock()>=job.deadline || !queue.length)))) job.stop=error;
            for (const s of batch) {
              s.failed=true;
              s.timedOut=error.code==='timeout';
            }
          }
          for (const s of batch) {
            if (!s.failed && s.complete[job.period]==null && s.round<(job.token?24:6)) queue.push(s);
          }
        }
      }
      await run();
    }
    async function run(base,spec,force,version) {
      const saved=await storage.get([GP.keys.settings,cacheKey]);
      const settings=GP.state(saved).settings;
      const now=clock(),date=GP.day(now);
      const cache=saved[cacheKey]?.date===date?saved[cacheKey].rows:{};
      const job={version,period:spec.period,token:settings.githubToken,deadline:now+18000};
      const candidates=GP.candidates(base.items,spec,settings);
      const scans=[];
      const order=[spec.metric,...GP.metrics.filter(k=>k!==spec.metric)];
      for (const r of candidates) {
        for (const metric of order) {
          const s=scanFor(r,metric,now);
          const stored=cache[s.name]?.[metric];
          if (!force && stored?.retryPeriod===spec.period && stored.retryAt>now) {
            job.cooling=true;
            continue;
          }
          if (!force && GP.fresh(stored,settings,now) &&
              (stored.counts[spec.period]!=null || stored.attempted===spec.period)) continue;
          scans.push(s);
        }
      }
      await collect(job,scans);
      if (version!==generation || GP.day(clock())!==date) throw problem('changed');
      if (scans.length) await lock(async()=>{
        if (generation!==version) throw problem('changed');
        const prior=(await storage.get(cacheKey))[cacheKey];
        const rows=prior?.date===date?prior.rows:{};
        for (const s of scans) {
          // An unsuccessful forced refresh must not resurrect an older count on the next tab.
          if (!s.round && !s.failed && !force) continue;
          const row=rows[s.name] ||= {};
          const entry={ts:now,counts:s.complete,attempted:job.stop?null:spec.period};
          // Reopening a tab after a slow scan should not immediately repeat its pagination.
          if ((s.timedOut || job.stop?.code==='timeout') && s.complete[spec.period]==null) {
            entry.attempted=null;
            entry.retryPeriod=spec.period;
            entry.retryAt=clock()+60000;
          }
          row[s.metric]=entry;
          cache[s.name]=row;
        }
        const names=Object.keys(rows);
        if (names.length>GP.cacheLimits.verified) {
          const last=name=>Math.max(rows[name].stars?.ts||0,rows[name].forks?.ts||0);
          names.sort((a,b)=>last(b)-last(a));
          for (const name of names.slice(GP.cacheLimits.verified)) delete rows[name];
        }
        await storage.set({[cacheKey]:{date,rows}});
      });
      let incomplete=false,oldest=now;
      const items=candidates.map(row=>{
        const growth={};
        for (const period of periods) {
          const values={};
          for (const metric of GP.metrics) {
            const entry=cache[row.fullName]?.[metric];
            const valid=GP.fresh(entry,settings,now) && (!force || entry.ts===now);
            values[metric]=valid ? entry.counts[period] ?? null : null;
            if (period===spec.period) {
              if (values[metric]==null) incomplete=true;
              else oldest=Math.min(oldest,entry.ts);
            }
          }
          growth[period]=values;
        }
        return {...row,growth};
      });
      return GP.project({...base,items,ts:oldest,direct:true,more:false,source:'timestamps',
        warning:job.stop?.code || (job.cooling?'timeout':incomplete?'incomplete':base.warning),until:job.stop?.until || base.until,
        stale:!!base.stale},spec,now);
    }
    function query(base,input,force=false) {
      const {spec,key}=GP.plan(input);
      if (spec.period==='all') return Promise.resolve(base);
      const id=key+spec.period+JSON.stringify(base.items.map(r=>r.fullName));
      if (!pending.has(id)) {
        const promise=run(base,spec,force,generation).finally(()=>{
          if (pending.get(id)===promise) pending.delete(id);
          if (!pending.size) pageCache.clear();
        });
        pending.set(id,promise);
      }
      return pending.get(id);
    }
    function clear() {
      generation++;
      pending.clear();
      publicPages.clear();
      pageCache.clear();
      return lock(()=>storage.remove(cacheKey));
    }
    return {query,clear};
  }
  return {create};
})();
