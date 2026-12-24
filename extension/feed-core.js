'use strict';

// Shared by the page and worker. No scripts, custom headers, cookies or arbitrary selectors.
globalThis.GPFeeds=(()=>{
  const keys=['title','link','summary','date','value'];
  const maxSources=12,maxBytes=1024*1024;
  const fail=code=>{throw Object.assign(Error(code),{code});};
  function endpoint(raw) {
    if(typeof raw!=='string'||raw.length>2048||!/^\s*https:\/\//i.test(raw))fail('url');
    let url;
    try {url=new URL(raw.trim());} catch {fail('url');}
    const host=url.hostname;
    if(url.protocol!=='https:'||url.username||url.password||url.port||!host.includes('.')||
       host.length>253||!host.split('.').every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(p))||
       /(?:^|\.)(?:\d+|localhost|local|localdomain|internal|lan|home|arpa|onion)$/.test(host))fail('url');
    for(const name of url.searchParams.keys())
      if(/^(?:(?:access|auth|api|private|bearer|refresh)[_-]?)?(?:token|secret|key|password|signature|sig|auth|authorization)$/i.test(name))fail('sensitive');
    url.hash='';
    return url.href;
  }
  function fields(path,xml=false) {
    if(typeof path!=='string'||path.length>128)fail('rule');
    if(!path||path==='$')return [];
    const parts=path.replace(/^\$(?=\.|\[)/,'').replace(/\[(\d{1,5})\]/g,'.$1').replace(/^\./,'').split('.');
    if(parts.length>12||parts.some((part,i)=>!part||part.length>64||
        !(xml && i===parts.length-1 && /^@[\w:-]+$/.test(part) || /^[\p{L}\p{N}_:-]+$/u.test(part))||
        ['__proto__','prototype','constructor'].includes(part)))fail('rule');
    return parts;
  }
  function normalize(raw) {
    const kind=raw?.kind;
    if(!['json','rss'].includes(kind)||!/^feed-[a-f0-9-]{8,40}$/.test(raw.id))fail('format');
    const url=endpoint(raw.url);
    const title=typeof raw.title==='string'?raw.title.trim().replace(/\s+/g,' ').slice(0,40):'';
    const limit=Number(raw.limit??6),minutes=raw.minutes===''?NaN:Number(raw.minutes??30);
    if(!Number.isInteger(limit)||limit<1||limit>20)fail('count');
    if(!Number.isInteger(minutes)||minutes<0||minutes>1440||minutes>0&&minutes<5)fail('interval');
    const mode=['list','cards','number'].includes(raw.mode)?raw.mode:'list';
    const sort=['date','value'].includes(raw.sort)?raw.sort:'source';
    const rules={};
    for(const key of ['items',...keys]) {
      const value=String(raw.rules?.[key]??'').trim();
      if(value) {
        fields(value,kind==='rss'&&key!=='items');
        rules[key]=value;
      }
    }
    return {id:raw.id,kind,title,url,limit,minutes,mode,sort,rules};
  }
  // The session holds mapped records, independent of any panel's presentation.
  const signature=feed=>JSON.stringify([feed.url,feed.kind,feed.rules]);
  return {keys,maxSources,maxBytes,fail,endpoint,fields,normalize,signature};
})();
