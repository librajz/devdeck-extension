'use strict';

// Worker composition root. A provider owns its storage, request policy and optional capabilities.
// The source id is a packaged declaration, never a URL or a script supplied by a caller.
globalThis.GPSources=(()=>{
  function create({storage,request,current}) {
    const api=GitTransport.queue({storage,request});
    const updates=GitUpdates.create({storage,request:api,current});
    const providers=GPRuntime.registry([
      {id:'github',authenticated:true,open(){
        const repos=GitData.create({storage,request:api});
        const timestamps=GitDirect.create({storage,request:api});
        return {
          query:repos.query,snapshot:repos.snapshot,maintain:repos.maintain,
          async verify(input,items,force) {
            if (!Array.isArray(items) || input.period==='all') return;
            const result=await timestamps.query({items},input,force);
            return {ts:result.ts,warning:result.warning,until:result.until,
              items:result.items.map(({fullName,growth})=>({fullName,counts:growth[input.period]}))};
          },
          async clear(reset) {await timestamps.clear();await repos.clear(reset);}
        };
      }},
      {id:'events',open:()=>GitRankings.create({storage,request})},
      {id:'feed',open:()=>GPFeedRequest.create({request})}
    ]);
    const services=new Map();
    function get(id) {
      const provider=providers.get(id);
      if (!services.has(id)) services.set(id,provider.open());
      return services.get(id);
    }
    function resolve(message) {
      const {source,input}=message;
      // Older open tabs send input.events without a separate source id.
      const id=source??GP.sourceFor(input);
      if ((id==='events')!==!!input?.events) throw {code:'query'};
      return get(id);
    }
    async function clear(credentialsChanged=false) {
      for (const provider of providers.list) {
        if (!credentialsChanged || provider.authenticated) await get(provider.id).clear?.(credentialsChanged);
      }
    }
    return {
      query:message=>resolve(message).query(message.input,!!message.force),
      verify:message=>resolve(message).verify?.(message.input,message.items,!!message.force),
      snapshot:()=>get('github').snapshot(true),
      maintain:()=>get('github').maintain(),
      release:force=>updates.check(!!force),
      clear
    };
  }
  return {create};
})();
