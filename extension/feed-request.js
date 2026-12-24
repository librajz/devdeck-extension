'use strict';

globalThis.GPFeedRequest=(()=>{
  const {maxBytes,fail,endpoint}=GPFeeds;
  async function read(response) {
    if(!response.body)fail('format');
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let size=0,text='';
    try {
      if(Number(response.headers.get('content-length'))>maxBytes)fail('oversize');
      for(;;) {
        const {value,done}=await reader.read();
        if(done)break;
        size+=value.byteLength;
        if(size>maxBytes)fail('oversize');
        text+=decoder.decode(value,{stream:true});
      }
      return text+decoder.decode();
    }finally{
      reader.cancel().catch(()=>{});
    }
  }
  function create({request,clock=Date.now,timeout=9000}) {
    const jobs=GPRuntime.flights(),waiting=[],backoff=new Map(),active=new Set();
    let running=0,generation=0;
    function drain() {
      while(running<2 && waiting.length) {
        const job=waiting.shift();
        running++;
        job.work().then(job.resolve,job.reject).finally(()=>{running--;drain();});
      }
    }
    async function download(url,version) {
      const origin=new URL(url).origin;
      if(version!==generation)fail('changed');
      if(backoff.get(origin)>clock())fail('limited');
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
      active.add(controller);
      try {
        const response=await request(url,{method:'GET',credentials:'omit',redirect:'error',mode:'cors',
          referrerPolicy:'no-referrer',cache:'no-store',signal:controller.signal});
        if(response.status===429){
          const after=response.headers.get('retry-after');
          const delay=Number(after)*1000 || Date.parse(after)-clock() || 60000;
          backoff.set(origin,clock()+Math.max(60000,Math.min(delay,86400000)));
          if(backoff.size>32)backoff.delete(backoff.keys().next().value);
          fail('limited');
        }
        if(!response.ok)fail(response.status===401||response.status===403?'denied':'http');
        const text=await read(response);
        if(controller.signal.aborted)fail('timeout');
        if(version!==generation)fail('changed');
        return {text,ts:clock()};
      }catch(err){
        if(version!==generation)fail('changed');
        if(controller.signal.aborted)fail('timeout');
        if(typeof err.code==='string')throw err;
        fail('network');
      }finally{
        clearTimeout(timer);
        active.delete(controller);
      }
    }
    function query(input) {
      const url=endpoint(input?.url),version=generation;
      return jobs.run(url,()=>new Promise((resolve,reject)=>{
        if(waiting.length>=24)fail('limited');
        waiting.push({work:()=>download(url,version),resolve,reject});
        drain();
      }));
    }
    function clear() {
      generation++;
      jobs.clear();
      for(const controller of active)controller.abort();
      for(const job of waiting.splice(0))job.reject({code:'changed'});
    }
    return {query,clear};
  }
  return {create};
})();
