'use strict';

// Release metadata only. Extension code is installed by the user or Chrome Web Store.
globalThis.GitUpdates = (() => {
  const repository='librajz/gitpulse-extension';
  const key=['gitpulse','releases','v1'].join('.');
  function version(value) {
    const s=String(value || '').replace(/^v/,'');
    if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(s)) return null;
    const parts=s.split('.').map(Number);
    return parts.every(n=>Number.isInteger(n) && n<=65535)?parts:null;
  }
  function newer(a,b) {
    const x=version(a),y=version(b);
    if (!x || !y) return false;
    for (let i=0;i<4;i++) if ((x[i]||0)!==(y[i]||0)) return (x[i]||0)>(y[i]||0);
    return false;
  }
  function create({storage,request,clock=Date.now,current,repo=repository,timeout=10000}) {
    if (!version(current) || !/^[\w-]+\/[\w.-]+$/.test(repo)) throw Error('invalid release configuration');
    let pending;
    const base='https://github.com/'+repo;
    const present=entry=>({...entry,current,available:newer(entry.latest,current)});
    async function run(force) {
      const saved=(await storage.get(key))[key];
      const now=clock();
      const valid=saved?.schema===2 && saved?.repo===repo && Number.isFinite(saved.at) && saved.at<=now;
      const ttl=saved?.status==='ok' || saved?.status==='unpublished'?86400000:900000;
      if (valid && now<Math.max(saved.until||0,saved.at+(force?60000:ttl))) return present(saved);
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),timeout);
      let result={schema:2,repo,at:now,url:base+'/releases',latest:'',status:'unpublished'};
      try {
        const response=await request('https://api.github.com/repos/'+repo+'/releases/latest',
          {headers:{Accept:'application/vnd.github+json'},signal:controller.signal});
        if (response.status!==404) {
          if (!response.ok) throw Object.assign(Error('release'),{code:response.status===403 || response.status===429?'rate':'network'});
          const text=await response.text();
          if (text.length>262144) throw Error('release too large');
          const data=JSON.parse(text);
          if (data.draft || data.prerelease || !version(data.tag_name) || typeof data.html_url!=='string' ||
              !data.html_url.startsWith(base+'/releases/tag/') || new URL(data.html_url).origin!=='https://github.com')
            throw Error('invalid release');
          result={...result,latest:data.tag_name.replace(/^v/,''),url:data.html_url,status:'ok'};
        }
      } catch (err) {
        result={...(valid?saved:result),repo,at:now,status:err.code==='rate'?'rate':'error',
          until:Math.max(now+900000,Number(err.until)||0)};
      } finally {clearTimeout(timer);}
      await storage.set({[key]:result});
      return present(result);
    }
    function check(force=false) {
      if (!pending) pending=run(!!force).finally(()=>{pending=null;});
      return pending;
    }
    return {check};
  }
  return {repository,version,newer,create};
})();
