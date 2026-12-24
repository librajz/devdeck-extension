'use strict';

// One static snapshot, six locally selectable boards. Never falls back to candidate search.
globalThis.GitRankings = (() => {
  const url='https://raw.githubusercontent.com/librajz/gitpulse-extension/rankings/snapshot.json';
  const key=['gitpulse','rankings','v1'].join('.');
  const maxBytes=2*1024*1024;
  const sourceDay=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
  const stamp=s=>typeof s==='string' && s.endsWith('Z')?Date.parse(s):NaN;
  function periodStart(period,now) {
    const d=new Date(now+8*3600000);
    d.setUTCHours(0,0,0,0);
    if (period==='weekly') d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
    if (period==='monthly') d.setUTCDate(1);
    return d.getTime()-8*3600000;
  }
  function validate(body,now) {
    if (body?.schema!==1 || body.coverage!=='observed-public-events' || body.globalComplete!==false ||
        body.timeZone!=='Asia/Shanghai' || !Number.isFinite(stamp(body.startedAt)) ||
        !Number.isFinite(stamp(body.generatedAt)) || stamp(body.generatedAt)>now+300000 ||
        !Number.isInteger(body.ingestedHours) || body.ingestedHours<0 ||
        body.collectedThrough!==null && !Number.isFinite(stamp(body.collectedThrough)))
      throw Object.assign(Error('format'),{code:'format'});
    for (const period of ['daily','weekly','monthly']) {
      const entry=body.periods?.[period];
      if (!Number.isFinite(stamp(entry?.start)) || typeof entry.partial!=='boolean') throw {code:'format'};
      for (const metric of ['stars','forks']) {
        const rows=entry[metric];
        if (!Array.isArray(rows) || rows.length>1000) throw {code:'format'};
        const names=new Set();
        let previous=Infinity;
        for (const row of rows) {
          if (!Array.isArray(row) || row.length!==4 || !GP.validName(row[1]) || names.has(row[1]) ||
              ![row[2],row[3]].every(n=>Number.isSafeInteger(n) && n>=0)) throw {code:'format'};
          const amount=row[metric==='stars'?2:3];
          if (!amount || amount>previous) throw {code:'format'};
          previous=amount;names.add(row[1]);
        }
      }
    }
    for(const entry of Object.values(body.repositories||{})){
      if(!Array.isArray(entry) || entry.length!==6 || !entry.slice(0,2).every(n=>Number.isSafeInteger(n)&&n>=0) ||
        typeof entry[2]!=='string' || entry[2].length>360 && (entry[2].length>720 || [...entry[2]].length>360) || typeof entry[3]!=='string' ||
        !Array.isArray(entry[4]) || entry[4].length>10 || !entry[4].every(t=>typeof t==='string' && t.length<=40) ||
        !Number.isSafeInteger(entry[5]) || entry[5]<0)throw {code:'format'};
    }
    for(const trend of Object.values(body.trends||{}))for(const metric of GP.metrics)
      if(!Array.isArray(trend[metric]) || trend[metric].length>24 || !trend[metric].every(n=>Number.isSafeInteger(n)&&n>=0))throw {code:'format'};
    for(const topics of Object.values(body.topicExtras||{}))
      if(!Array.isArray(topics) || topics.length>10 || !topics.every(t=>typeof t==='string'&&t.length<=50))throw {code:'format'};
    for(const topics of Object.values(body.topicsFull||{}))
      if(!Array.isArray(topics) || topics.length>20 || !topics.every(t=>typeof t==='string'&&t.length<=50))throw {code:'format'};
    return body;
  }
  function create({storage,request,clock=Date.now,timeout=10000}) {
    const pending=GPRuntime.flights();
    let memory,search,catalogRetryUntil=0,generation=0;
    function check(version) {
      if (version!==generation) throw {code:'changed'};
    }
    async function load(force,version) {
      const now=clock();
      if (!memory) {
        const saved=await storage.get(key);
        check(version);
        memory=saved[key];
      }
      const valid=memory && Number.isFinite(memory.at) && memory.at<=now && now-memory.at<86400000;
      if (valid && memory.format===2 && now-memory.at<(memory.failed?300000:!memory.body?.ingestedHours || !memory.body?.search?60000:force?60000:1800000)) {
        if (memory.failed && !memory.body) throw {code:memory.warning};
        return memory;
      }
      const previous=memory;
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
      try {
        const response=await request(url,{signal:controller.signal,cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer'});
        check(version);
        if (response.status===404) memory={format:2,at:now,body:null};
        else {
          if (!response.ok) throw {code:response.status===429?'rate':'network'};
          if (Number(response.headers.get('content-length'))>maxBytes) throw {code:'format'};
          const text=await response.text();
          check(version);
          if (text.length>maxBytes) throw {code:'format'};
          memory={format:2,at:now,body:validate(JSON.parse(text),now),watch:previous?.watch};
          if(memory.watch?.revision!==memory.body.search?.revision)delete memory.watch;
        }
        await storage.set({[key]:memory});
        check(version);
        return memory;
      } catch (error) {
        check(version);
        memory={format:2,at:now,body:valid?previous.body:null,watch:valid?previous.watch:undefined,
          failed:true,stale:true,warning:error.code||'network'};
        try {await storage.set({[key]:memory});} catch {}
        check(version);
        if (memory.body) return memory;
        throw Object.assign(Error(memory.warning),{code:memory.warning});
      } finally {clearTimeout(timer);}
    }
    async function query(input,force=false,retried=false) {
      if (!['daily','weekly','monthly'].includes(input.period) || !GP.metrics.includes(input.metric)) throw {code:'query'};
      const version=generation;
      const saved=await pending.run(key,()=>load(!!force,version));
      check(version);
      const body=saved.body,now=clock(),today=sourceDay(now);
      const entry=body?.periods[input.period];
      const period=entry && stamp(entry.start)===periodStart(input.period,now)?entry:null;
      const ready=period && body.collectedThrough && stamp(body.collectedThrough)>stamp(period.start);
      const dataAt=body && Math.min(stamp(body.generatedAt),body.collectedThrough?stamp(body.collectedThrough):stamp(body.generatedAt));
      const delayed=body && now-dataAt>3*3600000;
      const limit=Math.min(1000,Math.max(1,Number(input.limit)||50));
      let items=[],keywordRankingConfirmed=false,unknownMaximum=0;
      const keyword=Array.isArray(input.terms);
      if(ready && keyword){
        search ||= GitEventSearch.create({request});
        let cache;
        try {cache=await search.query(body,input,memory.watch);}
        catch(error){
          check(version);
          if(error.code!=='catalog-changed' || retried)throw error;
          // A publication can replace content-addressed files while an older manifest is cached.
          // Discard that scan and reload once. Never rank the successfully downloaded subset.
          if(memory.body===body && !pending.has(key)){
            if(clock()<catalogRetryUntil)throw error;
            catalogRetryUntil=clock()+60000;
            memory={...memory,at:clock()-1800001};
          }
          return query(input,false,true);
        }
        check(version);
        if(memory.body!==body) {
          if(retried)throw {code:'catalog-changed'};
          return query(input,false,true);
        }
        if(cache!==memory.watch){
          const next={...memory,watch:cache};
          if(new TextEncoder().encode(JSON.stringify(next)).length<maxBytes){memory=next;await storage.set({[key]:memory});}
          check(version);
        }
        const ids=cache.pools[input.selected||''][input.period][input.metric].slice(0,limit);
        unknownMaximum=cache.unseen[input.selected||''][input.period][input.metric];
        const cutoff=ids.length>=limit?GitEventSearch.amount(cache.rows[ids.at(-1)],input.period,input.metric):0;
        keywordRankingConfirmed=unknownMaximum===0 || ids.length>=limit && unknownMaximum<cutoff;
        items=ids.map((id,candidate)=>{
          const r=cache.rows[id],pos=8+['daily','weekly','monthly'].indexOf(input.period)*2;
          return {id,fullName:r[1],description:r[2],language:r[3],topics:r[4],stars:r[5],forks:r[6],
            metadataAt:r[7]*1000,series:body.trends?.[id]?.[input.metric]||[],seriesKind:'event-hours',candidate,growth:{[input.period]:{stars:r[pos],forks:r[pos+1],
              partial:period.partial || !keywordRankingConfirmed}}};
        });
      }else if(ready){
        items=period[input.metric].slice(0,limit).map(([id,fullName,stars,forks],candidate)=>{
          const meta=body.repositories?.[id];
          return {id,fullName,stars:meta?.[0]??null,forks:meta?.[1]??null,description:meta?.[2]||'',
            language:meta?.[3]||'',topics:body.topicsFull?.[id]||[...(meta?.[4]||[]),...(body.topicExtras?.[id]||[])],metadataAt:(meta?.[5]||0)*1000,
            series:body.trends?.[id]?.[input.metric]||[],seriesKind:'event-hours',candidate,
            growth:{[input.period]:{stars,forks,partial:period.partial}}};
        });
      }
      return GP.project({source:'events',ts:now,items,more:false,eventDate:today,
        eventStatus:ready?'ready':delayed?'delayed':'preparing',eventMeta:body?{startedAt:body.startedAt,generatedAt:body.generatedAt,
          collectedThrough:body.collectedThrough,timeZone:body.timeZone,globalComplete:false,
          partial:!period || period.partial,minuteGapHours:body.minuteGapHours||[],unattributed:period?.unattributed||body.unattributed||{},
          keyword,keywordRankingConfirmed,unknownMaximum,
          metadataRepositories:body.search?.metadataCompleteRepositories??body.search?.metadataRepositories??0,
          metadataPending:body.search?.metadataPendingFull??body.search?.metadataPending??0,
          metadataUnavailable:body.search?.metadataUnavailable||0,metadataUnindexed:body.search?.metadataUnindexed,
          metadataProgress:body.search?.progress||{},
          repositories:body.search?.repositories||0}:null,
        stale:!!saved.stale || !!delayed,warning:saved.warning || (delayed?'events-lag':undefined)},input,now);
    }
    async function clear() {
      generation++;
      pending.clear();
      memory=search=null;
      catalogRetryUntil=0;
      await storage.remove(key);
    }
    return {query,clear};
  }
  return {create,validate,url,key,sourceDay};
})();
