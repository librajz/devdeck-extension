'use strict';

// One authenticated-API transport per worker. Static rankings never enter this queue.
globalThis.GitTransport=(()=>{
  const {keys}=GP;
  const issue=(code,until)=>Object.assign(new Error(code),{code,until});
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
  return {queue,retryTime};
})();
