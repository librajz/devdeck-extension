'use strict';

globalThis.GPNetwork=(()=>{
  const {address}=GPTools;
  const speedURL='https://speed.cloudflare.com';

  const reputation='https://my.ippure.com';
  const opts={credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'};
  function quality(data,language='zh-CN') {
    if (typeof data?.ip!=='string') return null;
    const found=address(data.ip);
    if (found?.kind!=='public') return null;
    const valid=found.version===4 && Number.isFinite(data.fraudScore) && data.fraudScore>=0 && data.fraudScore<=100;
    return {ip:found.ip,version:found.version,score:valid?data.fraudScore:null,
      residential:typeof data.isResidential==='boolean'?data.isResidential:null,
      broadcast:typeof data.isBroadcast==='boolean'?data.isBroadcast:null,
      org:data.asOrganization,asn:data.asn?'AS'+data.asn:'',zone:data.timezone,
      location:GPTools.location({...data,country_code:data.countryCode},language)};
  }
  // Only a public address actually reported by STUN is a usable mapping.
  function stun(Peer,signal,timeout=4000) {
    if (!Peer || signal.aborted) return Promise.resolve(null);
    return new Promise(resolve=>{
      let peer,done=false,ipv6,result;
      const timer=setTimeout(finish,timeout);
      function finish() {
        if (done) return;
        done=true;
        clearTimeout(timer);
        signal.removeEventListener('abort',finish);
        if (peer) {
          peer.onicecandidate=peer.onicegatheringstatechange=null;
          peer.close();
        }
        resolve(signal.aborted?null:result||ipv6||null);
      }
      signal.addEventListener('abort',finish,{once:true});
      try {
        peer=new Peer({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]});
        peer.onicecandidate=({candidate})=>{
          if (!candidate) return finish();
          if (candidate.type!=='srflx' || typeof candidate.address!=='string') return;
          const found=address(candidate.address);
          if (found?.kind!=='public') return;
          if (found.version===6) {ipv6??=found;return;}
          result=found;
          finish();
        };
        peer.onicegatheringstatechange=()=>{
          if (peer.iceGatheringState==='complete') finish();
        };
        peer.createDataChannel('ip');
        peer.setLocalDescription().catch(finish);
      } catch {finish();}
    });
  }
  async function exitIP(request,signal,language='zh-CN') {
    if (signal.aborted) throw Error('cancelled');
    const response=await request(reputation+'/v1/info',{...opts,signal});
    if (!response.ok) throw Error('network');
    const info=quality(await response.json(),language);
    if (!info) throw Error('invalid-response');
    return info;
  }
  function stats(times) {
    if (!times.length) return {latency:null,jitter:null};
    const sorted=[...times].sort((a,b)=>a-b);
    const mid=Math.floor(sorted.length/2);
    const latency=(sorted[mid]+sorted[sorted.length-1-mid])/2;
    const diff=times.slice(1).reduce((s,n,i)=>s+Math.abs(n-times[i]),0);
    return {latency,jitter:times.length>1?diff/(times.length-1):null};
  }
  const profiles={latency:{count:12,down:0,up:0},quick:{count:6,down:5000000,up:1000000},full:{count:10,down:25000000,up:5000000}};
  async function measure(profile,{request,signal,progress,now=()=>performance.now()}) {
    if (!Object.hasOwn(profiles,profile)) throw Error('profile');

    const {count,down,up}=profiles[profile];
    const total=count+(down?2:0),times=[];
    let step=0;
    const result={times,down:null,up:null,latency:null,jitter:null};
    const report=phase=>progress({...result,times:[...times],step,total,phase});
    async function sample(bytes,upload=false) {
      if (signal.aborted) throw Error('cancelled');
      const scope=new AbortController();
      const cancel=()=>scope.abort();
      signal.addEventListener('abort',cancel,{once:true});
      const timeout=setTimeout(cancel,bytes?25000:7000);
      const body=upload?new Uint8Array(bytes):undefined;
      const path=upload?'/__up':'/__down?bytes='+bytes;
      const start=now();
      try {
        const response=await request(speedURL+path,{...opts,signal:scope.signal,method:upload?'POST':'GET',body});
        if (!response.ok) throw Error('network');
        if (!upload && bytes && response.body?.getReader) {
          const reader=response.body.getReader();
          let received=0,last=start;
          try {
            while (true) {
              const {done,value}=await reader.read();
              if (done) break;
              received+=value.byteLength;
              if (received>bytes) {await reader.cancel();throw Error('size');}
              const tick=now();
              if (tick-last>=90 && received<bytes) {
                progress({...result,times:[...times],phase:'down',step:step+received/bytes,total,
                  down:received*8/((tick-start)*1000)});
                last=tick;
              }
            }
          } finally {reader.releaseLock();}
          if (received!==bytes) throw Error('size');
        } else {
          const data=await response.arrayBuffer();
          if (!upload && data.byteLength!==bytes) throw Error('size');
        }
        const ms=now()-start;
        if (ms<=0) throw Error('timing');
        return bytes?bytes*8/(ms*1000):ms;
      } catch (e) {
        if (signal.aborted) throw Error('cancelled');
        if (scope.signal.aborted) throw Error('timeout');
        throw e;
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort',cancel);
      }
    }
    report('warm');
    await sample(0);
    for (let i=0;i<count;i++) {
      report('ping');
      times.push(await sample(0));
      Object.assign(result,stats(times));
      step++;
    }
    for (const [phase,size] of [['down',down],['up',up]]) {
      if (!size) continue;
      report(phase);
      result[phase]=await sample(size,phase==='up');
      step++;
    }
    report('done');
    return result;
  }
  return {quality,stun,exitIP,stats,measure};
})();
