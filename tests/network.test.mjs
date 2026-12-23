import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/utilities.js';
import '../extension/network.js';
const {quality,stun,exitIP,stats,measure}=GPNetwork;
const signal=new AbortController().signal;
const pure={ip:'1.1.1.1',fraudScore:0,isResidential:false,isBroadcast:false};

function fakePeer(onStart) {
  let closed=0,config;
  class Peer {
    constructor(opts) {config=opts;}
    createDataChannel(label) {this.label=label;}
    async setLocalDescription() {onStart(this);}
    close() {closed++;}
  }
  return {Peer,closed:()=>closed,config:()=>config};
}
test('STUN collects only public server reflexive candidates and closes on the first IPv4',async()=>{
  const peer=fakePeer(pc=>{
    for (const [type,address] of [['host','1.1.1.1'],['relay','1.1.1.1'],['srflx','10.0.0.1'],
      ['srflx','100.64.1.1'],['srflx','masked.local'],['srflx',null],['srflx','2606:4700:4700::1111'],['srflx','8.8.8.8']])
      pc.onicecandidate({candidate:{type,address}});
  });
  assert.equal((await stun(peer.Peer,signal)).ip,'8.8.8.8');
  assert.deepEqual(peer.config(),{iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]});
  assert.equal(peer.closed(),1);
  const v6=fakePeer(pc=>{
    pc.onicecandidate({candidate:{type:'srflx',address:'2606:4700:4700::1111'}});
    pc.iceGatheringState='complete';pc.onicegatheringstatechange();
  });
  assert.equal((await stun(v6.Peer,signal)).version,6);
  assert.equal(v6.closed(),1);
});
test('STUN returns no invented fallback when unavailable, interrupted, blocked or timed out',async()=>{
  assert.equal(await stun(null,signal),null);
  assert.equal(await stun(class {constructor(){throw Error();}},signal),null);
  for(const start of [()=>{},()=>{throw Error('blocked');},pc=>pc.onicecandidate({candidate:null})]) {
    const p=fakePeer(start);
    assert.equal(await stun(p.Peer,signal,5),null);
    assert.equal(p.closed(),1);
  }
  const ctrl=new AbortController(),p=fakePeer(()=>{});
  const pending=stun(p.Peer,ctrl.signal);
  ctrl.abort();
  assert.equal(await pending,null);
  assert.equal(await stun(p.Peer,ctrl.signal),null);
  assert.equal(p.closed(),1);
});
test('HTTPS result is isolated from STUN and returns only the requested network fields',async()=>{
  const request=async(url,init)=>{
    assert.equal(url,'https://my.ippure.com/v1/info');
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    assert.equal(init.body,undefined);
    return Response.json({...pure,country:'China',countryCode:'CN',city:'上海',asn:123,userAgent:'demo'});
  };
  const result=await exitIP(request,signal);
  assert.equal(result.score,0);
  assert.equal(result.location,'中国 · 上海');
  assert.equal(result.asn,'AS123');
  assert.equal(result.userAgent,undefined);
  await assert.rejects(exitIP(request,AbortSignal.abort()),/cancelled/);
  await assert.rejects(exitIP(async()=>new Response('',{status:500}),signal),/network/);
  await assert.rejects(exitIP(async()=>Response.json({}),signal),/invalid-response/);
  for (const ip of ['::1','127.0.0.1','unknown',null]) assert.equal(quality({ip}),null);
  for (const fraudScore of [true,undefined,null,101,-1,'88']) assert.equal(quality({...pure,fraudScore}).score,null);
  assert.equal(quality({...pure,ip:'2606:4700:4700::1111'}).score,null);
});
test('fixed speed target, synthetic upload, median latency, successive jitter and payload integrity',async()=>{
  assert.deepEqual(stats([1,3,7,1]),{latency:2,jitter:4});
  assert.deepEqual(stats([]),{latency:null,jitter:null});
  let clock=0;
  for (const profile of ['quick','full','latency']) {
    const phases=[];
    const result=await measure(profile,{signal,now:()=>clock,progress:r=>phases.push(r.phase),
      request:async(url,options)=>{
        assert.equal(new URL(url).origin,'https://speed.cloudflare.com');
        assert.equal(options.credentials,'omit');
        const bytes=Number(new URL(url).searchParams.get('bytes'));
        if (options.method==='POST') {
          assert.ok([1e6,5e6].includes(options.body.length));
          assert.equal(options.body[0],0);
        }
        clock+=20;
        return {ok:true,arrayBuffer:async()=>({byteLength:bytes})};
      }});
    assert.equal(result.latency,20);
    assert.equal(result.jitter,0);
    assert.equal(result.down,profile==='latency'?null:profile==='quick'?2000:10000);
    assert.equal(phases.at(-1),'done');
  }
  const deps={signal,progress:()=>{},request:async()=>new Response('bad')};
  await assert.rejects(measure('quick',deps),/size/);
  await assert.rejects(measure('bad',deps),/profile/);

  await assert.rejects(measure('full',{...deps,signal:AbortSignal.abort()}),/cancelled/);
  await assert.rejects(measure('quick',{...deps,request:async()=>new Response(null,{status:429})}),/network/);
  const ctrl=new AbortController();
  await assert.rejects(measure('latency',{...deps,signal:ctrl.signal,request:async()=>{ctrl.abort();throw Error();}}),/cancelled/);
});

test('download meter uses actual bytes and rejects incomplete responses',async()=>{
  let clock=0;
  const events=[];
  const run=parts=>measure('quick',{signal,now:()=>clock,progress:r=>events.push(r),
    request:async url=>{
      clock+=20;
      if (!url.endsWith('=5000000')) return new Response(null);
      return {ok:true,body:{getReader:()=>({
        async read(){clock+=100;return parts.length?{value:{byteLength:parts.shift()}}:{done:true};},
        releaseLock(){},async cancel(){}
      })}};
    }});
  const result=await run([2500000,2500000]);
  assert.equal(result.down,125);
  const live=events.find(r=>r.phase==='down' && r.down!=null);
  assert.equal(live.step,6.5);
  assert.equal(live.down,2500000*8/120000);
  await assert.rejects(run([3000000]),/size/);
  await assert.rejects(run([5000001]),/size/);
});
