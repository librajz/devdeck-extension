'use strict';

// One in-memory preview per editor, discarded on close. Re-map the response without a new request.
globalThis.GPFeedForm=({t,send,config,remove,rename})=>{
  const {icon,esc}=Graphic;
  const {message,content,prompt,grant}=GPFeedPanels;
  let active,entry,tab='data',sample,sequence=0,timer;
  const previews=new Map();
  const hints={
    rss:['channel.item','title','link','description','pubDate','score'],
    json:['data.items','title','url','description','created_at','score']
  };
  const option=(name,key,label,selected)=>'<button type="button" data-opt="'+name+'" data-key="'+key+
    '" aria-pressed="'+(key===selected)+'">'+label+'</button>';
  const group=(title,name,options,value)=>'<div class="ws-option"><div>'+title+'</div><div class="ws-picks">'+
    options.map(([key,label])=>option(name,key,label,value)).join('')+'</div></div>';
  const input=(title,name,value,hint,max=128,type='text')=>'<label>'+title+'<input data-field="'+name+
    '" autocomplete="off" spellcheck="false" type="'+type+'" maxlength="'+max+'" placeholder="'+esc(hint)+
    '" value="'+esc(value??'')+'"></label>';
  function preview(error) {
    const out=config.querySelector('.source-preview');
    if(!out||!active)return;
    let feed;
    try {
      feed=GPFeeds.normalize(active);
      if(error)throw {code:error};
      if(sample?.url!==feed.url){
        out.textContent='';return;
      }
      const records=GPFeedFormat.records(feed,sample.text);
      const rows=GPFeedFormat.select(feed,records);
      previews.set(feed.id,{sig:GPFeeds.signature(feed),rows:records,ts:sample.ts});
      out.innerHTML=content(feed,rows.slice(0,3),t);
    }catch(err){
      out.innerHTML='<div class="feed-status">'+esc(message(err.code,t))+
        ((err.code==='network'||err.code==='permission')&&feed?prompt(feed,t):'')+'</div>';
    }
  }
  async function test(allow) {
    const id=++sequence;
    const out=config.querySelector('.source-preview');
    const button=config.querySelector('[data-test]');
    clearTimeout(timer);
    try{
      const feed=GPFeeds.normalize(active);
      if(allow)await grant(feed);
      if(id!==sequence)return;
      button.disabled=true;
      previews.delete(feed.id);
      sample=undefined;
      out.textContent=t('加载中…','Loading…');
      const reply=await send('query',{source:'feed',input:{url:feed.url}});
      if(id!==sequence)return;
      sample={url:feed.url,text:reply.text,ts:Date.now()};
      preview();
    }catch(err){if(id===sequence)preview(err.code||'format');}
    finally{
      if(id===sequence){
        button.disabled=false;
        out.scrollIntoView({block:'nearest'});
      }
    }
  }
  function draw() {
    const f=active,rss=f.kind==='rss',kind=rss?'RSS / Atom':'JSON API';
    const tabs='<div class="ws-picks feed-tabs">'+option('tab','data',t('数据与解析','Data & fields'),tab)+
      option('tab','style',t('展示与刷新','View & refresh'),tab)+'</div>';
    const labels=[t('列表路径','Items path'),t('标题','Title'),t('链接','Link'),t('摘要','Summary'),t('日期','Date'),t('数值','Value')];
    const fields=['items',...GPFeeds.keys].map((key,i)=>input(labels[i],'rules.'+key,f.rules[key],hints[f.kind][i])).join('');
    const data=input(t('名称','Name'),'title',f.title,kind,40)+input(t('公开 HTTPS 地址','Public HTTPS URL'),'url',f.url,
      rss?'https://example.org/feed.xml':'https://example.org/items.json',2048,'url')+
      '<div class="feed-rule-title">'+t('字段映射','Field paths')+'<small>'+t('留空自动识别','Blank for auto')+'</small></div>'+
      '<div class="feed-fields">'+fields+'</div><small class="feed-example">'+
      (rss?t('用点号分层，属性写作 link.@href','Use dots for nesting and link.@href for attributes'):
        t('支持 data.items、author.name、tags[0] 和 $','Supports data.items, author.name, tags[0] and $'))+'</small>';
    const style=group(t('展示方式','View'),'mode',[['list',t('列表','List')],['cards',t('卡片','Cards')],['number',t('指标','Metric')]],f.mode)+
      group(t('宽度','Width'),'full',[['auto',t('自动','Auto')],['full',t('整行','Full row')]],entry.full?'full':'auto')+
      group(t('排序','Sort'),'sort',[['source',t('原序','Original')],['date',t('最新','Newest')],['value',t('最高','Highest')]],f.sort)+
      '<div class="feed-fields">'+(f.mode==='number'?'':input(t('显示条数','Items'),'limit',f.limit,'1–20',2,'number'))+
      input(t('刷新间隔（分钟）','Interval (min)'),'minutes',f.minutes,'30',4,'number')+'</div>'+
      '<small class="feed-example">'+t('0 为手动，自动刷新为 5–1440 分钟','0 for manual, 5–1440 for auto-refresh')+'</small>';
    config.innerHTML='<div class="ws-label">'+icon(rss?'globe':'braces',16)+kind+
      '<button type="button" class="tool" data-delete title="'+t('删除数据源','Delete source')+'" aria-label="'+t('删除数据源','Delete source')+'">'+
      icon('trash',15)+'</button></div>'+tabs+(tab==='data'?data:style)+
      '<button type="button" class="soft test-source" data-test>'+icon('refresh-cw',14)+t('测试并预览','Test & preview')+'</button>'+
      '<div class="source-preview" role="status"></div>';
    if(sample?.url===f.url)preview();
  }
  function detach(){
    sequence++;clearTimeout(timer);
    active=null;
    config.onclick=config.oninput=null;
    config.classList.remove('feed-form');
  }
  function open(feed,item) {
    detach();
    entry=item;
    active=feed;
    tab='data';
    config.classList.add('feed-form');
    draw();
    config.scrollTop=0;
    config.oninput=e=>{
      const key=e.target.dataset.field;
      if(!key)return;
      if(key.startsWith('rules.'))active.rules[key.slice(6)]=e.target.value;
      else active[key]=e.target.value;
      if(key==='title')rename();
      if(key==='url'){
        sequence++;sample=undefined;
        config.querySelector('[data-test]').disabled=false;
        config.querySelector('.source-preview').textContent='';
      }
      clearTimeout(timer);
      if(sample)timer=setTimeout(()=>preview(),160);
    };
    config.onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.hasAttribute('data-test')||b.hasAttribute('data-grant'))return test(b.hasAttribute('data-grant'));
      if(b.hasAttribute('data-delete')){
        if(b.dataset.delete==='confirm')return remove(active.id);
        b.dataset.delete='confirm';
        b.textContent=t('确认删除','Confirm deletion');
        return;
      }
      const {opt,key}=b.dataset;
      if(!opt)return;
      sequence++;
      if(opt==='tab')tab=key;
      else if(opt==='full')entry.full=key==='full';
      else active[opt]=key;
      draw();
      config.querySelector('[data-opt="'+opt+'"][data-key="'+key+'"]')?.focus({preventScroll:true});
    };
  }
  function results() {
    if(active && sample?.url===active.url)preview();
    return previews;
  }
  return {open,detach,results};
};
