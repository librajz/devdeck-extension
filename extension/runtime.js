'use strict';

// Only packaged definitions are registered. User settings never supply executable code.
globalThis.GPRuntime=(()=>{
  function registry(definitions) {
    const entries=new Map();
    for (const definition of definitions) {
      const {id,api=1}=definition;
      if (typeof id!=='string' || !/^[a-z][a-z0-9-]*$/.test(id) || entries.has(id) || api!==1)
        throw new Error('Invalid module declaration');
      entries.set(id,Object.freeze({...definition,api}));
    }
    const list=Object.freeze([...entries.values()]);
    function get(id) {
      const entry=entries.get(id);
      if (!entry) throw Object.assign(new Error('Unsupported module'),{code:'unsupported'});
      return entry;
    }
    return Object.freeze({get,list});
  }

  // A cleared generation must not delete the replacement request when it settles.
  function flights(onIdle) {
    const jobs=new Map();
    function run(key,work) {
      if (jobs.has(key)) return jobs.get(key);
      const job=work().finally(()=>{
        if (jobs.get(key)!==job) return;
        jobs.delete(key);
        if (!jobs.size) onIdle?.();
      });
      jobs.set(key,job);
      return job;
    }
    return {run,has:key=>jobs.has(key),clear:()=>jobs.clear()};
  }
  return {registry,flights};
})();
