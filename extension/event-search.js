'use strict';

// Read every catalog shard before ranking. No Search candidates or cumulative floors.
globalThis.GitEventSearch = (() => {
  const periods=['daily','weekly','monthly'];
  const prefix='https://raw.githubusercontent.com/librajz/gitpulse-extension/rankings/';
  const amount=(r,p,m)=>r[8+periods.indexOf(p)*2+(m==='forks')];
  function matches(row,term) {
    const fields=[row[1],row[2],...row[4]].map(v=>v.toLowerCase());
    const text=term.toLowerCase().trim();
    if (/\b(?:topic|language|repo):/.test(text)) return text.split(/\s+/).every(word=>{
      if(word.startsWith('topic:'))return row[4].some(t=>t.toLowerCase()===word.slice(6));
      if(word.startsWith('language:'))return row[3].toLowerCase()===word.slice(9);
      if(word.startsWith('repo:'))return row[1].toLowerCase()===word.slice(5);
      return fields.some(v=>v.includes(word));
    });
    return fields.some(v=>v.includes(text));
  }
  function valid(row) {
    return Array.isArray(row) && [14,15].includes(row.length) && Number.isSafeInteger(row[0]) && row[0]>0 && GP.validName(row[1]) &&
      typeof row[2]==='string' && (row[2].length<=360 || row[2].length<=720 && [...row[2]].length<=360) && typeof row[3]==='string' && row[3].length<=80 &&
      Array.isArray(row[4]) && row[4].length<=20 && row[4].every(t=>typeof t==='string' && t.length<=50) &&
      row.slice(5,7).every(n=>n===null || Number.isSafeInteger(n) && n>=0) &&
      row.slice(7,14).every(n=>Number.isSafeInteger(n) && n>=0) && (row.length===14 || [0,1].includes(row[14]));
  }
  function create({request,timeout=20000}) {
    let pending;
    async function scan(body,terms,limit) {
      const catalog=body.search;
      if(!catalog || catalog.status!=='ready') throw {code:catalog?.status==='budget'?'catalog-budget':'catalog-pending'};
      if(catalog.schema!==1 || !/^[a-f0-9]{64}$/.test(catalog.revision) || !Array.isArray(catalog.parts) || catalog.parts.length>128 ||
        !Number.isSafeInteger(catalog.repositories) || !Number.isSafeInteger(catalog.metadataPending) ||
        catalog.metadataPending<0 || catalog.metadataPending>catalog.repositories)throw {code:'format'};
      let decoded=0,count=0,previous=0;
      const keys=['',...terms],pools=Object.create(null),unseen=Object.create(null);
      for(const key of keys){
        pools[key]=Object.fromEntries(periods.map(p=>[p,{stars:[],forks:[]}]));
        unseen[key]=Object.fromEntries(periods.map(p=>[p,{stars:0,forks:0}]));
      }
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
      async function download(entry,kind) {
        if(!new RegExp('^'+kind+'-[a-f0-9]{64}\\.json\\.gz$').test(entry.file) || !Number.isInteger(entry.bytes) || entry.bytes<1 || entry.bytes>2097152 ||
          !Number.isInteger(entry.decodedBytes) || entry.decodedBytes<2 || entry.decodedBytes>1048576 ||
          !Number.isInteger(entry.rows) || entry.rows<1)throw {code:'format'};
        const response=await request(prefix+entry.file,{signal:controller.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
        if(!response.ok)throw {code:response.status===404?'catalog-changed':'network'};
        if(Number(response.headers.get('content-length'))>entry.bytes)throw {code:'format'};
        const source=response.body.getReader(),compressed=[];let compressedSize=0;
        try{
          for(;;){const {done,value}=await source.read();if(done)break;
            compressedSize+=value.length;if(compressedSize>entry.bytes)throw {code:'format'};compressed.push(value);}
        }finally{await source.cancel().catch(()=>{});source.releaseLock();}
        const bytes=new Uint8Array(await new Blob(compressed).arrayBuffer());
        if(bytes.length!==entry.bytes)throw {code:'format'};
        const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
        if(entry.file!==kind+'-'+digest+'.json.gz')throw {code:'format'};
        const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        const reader=stream.getReader(),chunks=[];
        let size=0;
        try {
          for(;;){
            const {done,value}=await reader.read();if(done)break;
            size+=value.length;if(size>entry.decodedBytes)throw {code:'format'};
            chunks.push(value);
          }
        }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
        if(size!==entry.decodedBytes)throw {code:'format'};
        return {value:JSON.parse(await new Blob(chunks).text()),size};
      }
      async function part(entry){
        const decoded=await download(entry,'catalog'),raw=decoded.value;
        if(!Array.isArray(raw) || raw.length!==entry.rows || !raw.every(valid))throw {code:'format'};
        const rows=raw.map(row=>[...row.slice(0,14),row.length===15?row[14]:Number(row[5]!==null && row[7]>0 && row[4].length<10 && row[4].every(t=>t.length<40))]);
        let size=decoded.size;
        if(entry.extra){
          const extra=await download(entry.extra,'meta');size+=extra.size;
          if(!extra.value || Array.isArray(extra.value) || typeof extra.value!=='object' || Object.keys(extra.value).length!==entry.extra.rows)throw {code:'format'};
          const byId=new Map(rows.map(r=>[String(r[0]),r]));
          for(const [id,value]of Object.entries(extra.value)){
            const row=byId.get(id);
            if(!row || !Array.isArray(value) || ![2,3].includes(value.length) || ![0,1].includes(value[0]) ||
              !Array.isArray(value[1]) || value[1].length>10 || !value[1].every(t=>typeof t==='string'&&t.length<=50) ||
              value.length===3 && (!Array.isArray(value[2]) || value[2].length>20 || !value[2].every(t=>typeof t==='string'&&t.length<=50)))throw {code:'format'};
            row[4]=value[2]||[...row[4],...value[1]];row[14]=value[0];if(!valid(row))throw {code:'format'};
          }
        }
        return {rows,size};
      }
      try {
        for(let offset=0;offset<catalog.parts.length;offset+=2){
          const entries=catalog.parts.slice(offset,offset+2);
          const loaded=await Promise.all(entries.map(part));
          for(const chunk of loaded){
            decoded+=chunk.size;if(decoded>33554432)throw {code:'catalog-budget'};
            for(const row of chunk.rows){
              if(row[0]<=previous)throw {code:'format'};
              previous=row[0];count++;
              const matched=terms.filter(t=>matches(row,t));
              if(!row[14])for(const key of keys){
                if(key?matched.includes(key):matched.length)continue;
                for(const p of periods)for(const m of GP.metrics)unseen[key][p][m]=Math.max(unseen[key][p][m],amount(row,p,m));
              }
              if(!matched.length)continue;
              for(const key of ['',...matched])for(const p of periods)for(const m of GP.metrics){
                if(amount(row,p,m)>0)pools[key][p][m].push(row);
              }
            }
          }
          for(const key of keys)for(const p of periods)for(const m of GP.metrics)
            pools[key][p][m].sort((a,b)=>amount(b,p,m)-amount(a,p,m)||a[1].localeCompare(b[1])).splice(limit);
          // Let the worker handle messages between bounded chunks.
          await new Promise(resolve=>setTimeout(resolve,0));
        }
        if(count!==catalog.repositories || decoded!==(catalog.fullDecodedBytes??catalog.decodedBytes))throw {code:'format'};
        const rows={};
        for(const key of keys)for(const p of periods)for(const m of GP.metrics)
          pools[key][p][m]=pools[key][p][m].map(row=>(rows[row[0]]=row,row[0]));
        return {format:2,revision:catalog.revision,signature:JSON.stringify(terms),limit,pools,rows,unseen};
      } finally {clearTimeout(timer);controller.abort();}
    }
    async function query(body,input,saved) {
      const terms=[...new Set((input.terms||[]).map(t=>GP.clean(t,80)).filter(Boolean))].sort();
      if(!terms.length || terms.length>12 || input.selected && !terms.includes(input.selected))throw {code:'query'};
      const limit=Math.min(1000,Math.max(1,Number(input.limit)||10)),signature=JSON.stringify(terms);
      if(saved?.format===2 && saved.revision===body.search?.revision && saved.signature===signature && saved.limit>=limit)return saved;
      const key=body.search?.revision+signature+limit;
      if(pending?.key===key)return pending.promise;
      if(pending){await pending.promise.catch(()=>{});return query(body,input,saved);}
      const promise=scan(body,terms,limit).finally(()=>{if(pending?.key===key)pending=null;});
      pending={key,promise};return promise;
    }
    return {query};
  }
  return {create,matches,valid,amount};
})();
