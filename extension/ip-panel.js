'use strict';

globalThis.GPIPPanel=({pane,get,t,message,write,action})=>{
  const {icon,esc}=Graphic;
  const copy=t('复制','Copy');
  const card=(id,title,protocol,symbol,hint)=>'<section class="ip-card '+id+'" title="'+hint+'">'+
    '<div><button type="button" class="pick-ip" data-op="pick-'+id+'" aria-controls="ip-details">'+
    icon(symbol,17)+title+'</button><button type="button" class="tool" data-op="copy-'+id+
    '" aria-label="'+copy+' '+title+'" disabled>'+icon('copy',15)+'</button></div>'+
    '<strong aria-live="polite">—</strong><small>'+protocol+'<span></span></small></section>';
  const kinds={private:t('内网','Private'),loopback:t('回环','Loopback'),link:t('链路本地','Link-local'),special:t('保留地址','Reserved')};
  pane.innerHTML='<div class="ip-actions"><span role="status"></span>'+
    action('self',icon('refresh-cw',15)+t('刷新','Refresh'))+'</div><div class="ip-cards">'+
    card('local',t('本地公网 IP','Local public IP'),'STUN · UDP','monitor',
      t('Cloudflare STUN 看到的公网地址，也可能经过 VPN','The STUN route may also use a VPN'))+
    card('proxy',t('VPN / 代理出口','VPN / proxy exit'),'HTTPS · IPPure','globe',
      t('IPPure 看到的浏览器出口，未使用代理时为直连出口','Browser exit seen by IPPure. May be direct.'))+
    '</div><div class="ip-search"><label>'+t('查询其他 IP','Other IP')+
    '<input class="tool-input" maxlength="50" type="search" autocomplete="off" spellcheck="false" placeholder="IPv4 / IPv6"></label>'+
    action('lookup',t('查询','Look up'),'primary')+'</div>'+
    '<div class="ip-info" id="ip-details"><h3></h3><div class="tool-output" aria-live="polite"></div></div>';
  const input=get('.tool-input'),op=name=>get('[data-op="'+name+'"]');
  let local,proxy,other,active,manual,geo,localInfo,selected='local',searching=false;

  function showCard(id,data) {
    get('.'+id+' strong').textContent=data?.ip||(data===undefined?t('检测中…','Checking…'):t('未检测到','Unavailable'));
    get('.'+id+' small span').textContent=data?' · IPv'+data.version:'';
    op('copy-'+id).disabled=!data;
    op('pick-'+id).setAttribute('aria-pressed',String(id===selected && !searching));
  }
  function rows(info,withScore) {
    const type=info?.residential==null?'':info.residential?t('住宅','Residential'):t('非住宅','Non-residential');
    const allocation=info?.broadcast==null?'':info.broadcast?t('广播 IP','Broadcast'):t('原生 IP','Native');
    return [['IP',info?.ip],[t('归属地','Location'),info?.location],[t('运营商','ISP'),info?.isp],
      [t('机构','Organization'),info?.org!==info?.isp?info?.org:''],['ASN',info?.asn],
      [t('时区','Time zone'),info?.zone],[t('邮编','Postcode'),info?.postal],[t('经纬度','Coordinates'),info?.coordinates],
      [t('属性','Type'),[type,allocation].filter(Boolean).join(' · ')],
      [t('风险 / 纯净度','Risk / purity'),!withScore?'':info.score==null?'—':info.score+' / '+Number((100-info.score).toFixed(2))]];
  }
  function render() {
    showCard('local',local);
    showCard('proxy',proxy);
    const pending=local===undefined||proxy===undefined;
    op('self').disabled=pending;
    get('.ip-actions span').textContent=pending?t('检测中…','Checking…'):
      !local&&!proxy?t('检测失败','Check failed'):
      !local||!proxy?t('部分出口不可用','Incomplete results'):
      local.version!==proxy.version?t('地址族不同','Different IP versions'):
      local.ip===proxy.ip?t('出口相同','Same exit'):t('出口不同','Different exits');
    const target=GPTools.address(input.value);
    op('lookup').disabled=!!manual || target?.kind!=='public';
    op('lookup').textContent=manual?t('查询中…','Checking…'):t('查询','Look up');
    const home=selected==='local';
    const info=searching?other:home?localInfo||local:proxy;
    const items=searching && kinds[target?.kind]?
      [[t('地址类型','Type'),kinds[target.kind]],['IP',target.ip]]:rows(info,!!info && !searching && !home);
    if (!searching && home && local && !localInfo) {
      items.push([t('归属地','Location'),geo?t('查询中…','Checking…'):t('暂无数据','Unavailable')]);
    }
    get('.ip-info h3').textContent=searching?t('查询结果','Result'):home?
      t('本地公网 IP 详情','Local public IP details'):t('VPN / 代理详情','VPN / proxy details');
    const output=get('.tool-output');
    output.innerHTML=items.filter(([,v])=>v!=null&&v!=='').map(([label,value])=>
      '<div><span>'+label+'</span><code>'+esc(value)+'</code><button type="button" class="tool" data-op="copy" aria-label="'+
      copy+' '+label+'">'+icon('copy',15)+'</button></div>').join('');
    get('.ip-info').hidden=!output.childElementCount;
  }
  function stop(job) {
    if (!job) return;
    clearTimeout(job.timer);
    job.controller.abort();
  }
  function createJob() {
    const controller=new AbortController();
    return {controller,timer:setTimeout(()=>controller.abort(),6500)};
  }
  function hide() {
    stop(active);stop(manual);stop(geo);
    active=manual=geo=null;
    local=proxy=localInfo=undefined;
  }
  async function locate(ip) {
    const job=geo=createJob();
    try {
      const result=await GPTools.lookup(ip,globalThis.fetch,job.controller.signal,t('zh-CN','en'));
      if (geo===job && local?.ip===result.ip) localInfo=result;
    } catch {
      // Keep the verified STUN address even when its metadata is unavailable.
    } finally {
      clearTimeout(job.timer);
      if (geo===job) {geo=null;render();}
    }
  }
  function refresh() {
    hide();
    searching=false;
    other=null;
    message();
    const job=active=createJob();
    const {signal}=job.controller;
    render();
    const update=(id,data)=>{
      if (job!==active) return;
      if (id==='local') {
        local=data;
        if (local) locate(local.ip);
      } else proxy=data;
      if (local!==undefined && proxy!==undefined) {
        clearTimeout(job.timer);
        active=null;
      }
      render();
    };
    GPNetwork.stun(globalThis.RTCPeerConnection,signal).then(data=>update('local',data),()=>update('local',null));
    GPNetwork.exitIP(globalThis.fetch,signal,t('zh-CN','en')).then(data=>update('proxy',data),()=>update('proxy',null));
  }
  async function lookup() {
    const job=manual=createJob();
    searching=true;
    other=null;
    message();render();
    try {
      const result=await GPTools.lookup(input.value,globalThis.fetch,job.controller.signal,t('zh-CN','en'));
      if (manual===job) other=result;
    } catch {
      if (manual===job) message(t('查询失败，请重试','Lookup failed. Try again.'));
    } finally {
      clearTimeout(job.timer);
      if (manual===job) {manual=null;render();}
    }
  }
  input.oninput=()=>{
    searching=!!input.value.trim();
    stop(manual);
    manual=other=null;
    message();render();
    if (input.value.trim() && !GPTools.address(input.value)) message(t('请输入 IPv4 或 IPv6','Enter IPv4 or IPv6'));
  };
  input.onkeydown=e=>{if (e.key==='Enter' && !e.isComposing) op('lookup').click();};
  pane.onclick=e=>{
    const btn=e.target.closest('[data-op]');
    if (!btn) return;
    switch (btn.dataset.op) {
      case 'pick-local':case 'pick-proxy':
        selected=btn.dataset.op.slice(5);
        searching=false;
        stop(manual);
        manual=other=null;
        input.value='';
        message();render();return;
      case 'copy':return write(btn.previousElementSibling.textContent);
      case 'copy-local':return write(local?.ip);
      case 'copy-proxy':return write(proxy?.ip);
      case 'self':input.value='';other=null;return refresh();
      case 'lookup':return lookup();
    }
  };
  return {show(){selected='local';refresh();},hide};
};
