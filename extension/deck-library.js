'use strict';

// Everything in this dialog is local until the user adds a template.
globalThis.GPDeckLibrary=({modal,t,state,save})=>{
  const {esc,icon}=Graphic,{glyph,preview}=GPDeckVisual;
  const {create,parse,plan,maxBytes}=GPDeckTransfer;
  const tools=GPToolbox.tabs(t).map(([id])=>id);
  const tabs=[['packs','layout-grid',t('工作台','Workspaces')],['sources','globe',t('数据源','Sources')],
    ['import','inbox',t('导入','Import')],['share','arrow-up',t('分享与导出','Share & export')]];
  const button=(action,name,symbol,kind='soft')=>'<button type="button" class="'+kind+'" data-deck="'+action+'">'+
    icon(symbol,15)+esc(name)+'</button>';
  const caption=(data,id)=>data.layout.find(i=>i.id===id)?.title||data.groups.find(g=>g.id===id)?.title||
    data.feeds.find(f=>f.id===id)?.title||t(...GPWorkspace.definition(id).label);
  const map=data=>preview(data.layout,id=>caption(data,id));
  const summary=data=>[data.layout.length+t(' 模块',' modules'),data.feeds.length+t(' 源',' sources'),
    data.groups.length+t(' 组',' groups'),data.groups.reduce((n,g)=>n+g.routes.length,0)+t(' 路由',' routes')].join(' · ');
  const errors={
    large:t('模板不能超过 256 KiB','Maximum size is 256 KiB'),
    version:t('仅支持 DevDeck 模板 v1','Expected a DevDeck v1 template'),
    sensitive:t('地址或内容疑似包含凭据，请先移除','Remove possible credentials first'),
    url:t('仅支持公开 HTTPS 地址','Only public HTTPS addresses are supported'),
    name:t('请填写模板名称','Enter a template name'),
    json:t('请检查 JSON 格式','Check the JSON syntax'),
    capacity:t('容量不足，最多 12 个源、8 个分组','Limit of 12 sources and 8 groups'),
    empty:t('至少选择一个模块','Select at least one module'),
    file:t('文件读取失败，请重试','Could not read this file'),
    copy:t('复制失败，请下载文件','Copy failed. Download the file instead.')
  };
  const describe=err=>errors[err?.code]||t('模板内容或引用无效','Invalid template or missing reference');
  let tab,busy=false,revision=0,pending,replace=false;
  modal.className='templates';
  modal.innerHTML='<article><div class="modal-title"><h2 id="modal-title">'+icon('layout-grid',18)+t('模板与分享','Templates and sharing')+
    '</h2><button type="button" class="tool" data-action="close" aria-label="'+t('关闭','Close')+'">'+icon('x',17)+'</button></div>'+
    '<nav class="deck-tabs" role="tablist" aria-label="'+t('模板','Templates')+'">'+tabs.map(([key,symbol,name])=>
      '<button type="button" role="tab" id="deck-'+key+'" aria-controls="deck-content" data-pane="'+key+'">'+icon(symbol,15)+name+'</button>').join('')+
    '</nav><div id="deck-content" role="tabpanel"></div><div class="deck-foot"><div role="status" id="validation"></div><div class="deck-actions"></div></div></article>';
  const root=modal.querySelector('article'),content=root.querySelector('#deck-content');
  const status=root.querySelector('#validation'),actions=root.querySelector('.deck-actions');
  const note=(text='',error=false)=>{status.textContent=text;status.classList.toggle('issue',error);};
  function packs(){
    const configs=[
      [t('科技早报','Tech briefing'),'sspai ithome v2ex',t('少数派 · IT之家 · V2EX','SSPAI · IT Home · V2EX'),'mix'],
      [t('版本追踪','Release tracker'),'vue vscode node','Vue · VS Code · Node.js','date'],
      [t('社区热门','Community picks'),'hn hnpoints dev','Hacker News · DEV','value'],
      [t('开发工具台','Developer desk'),'',t('快捷工具 · 我的收藏','Utilities · Favorites'),'source']
    ];
    return configs.map(([title,list,subtitle,sort],i)=>{
      const items=list?list.split(' ').map(key=>GPTemplates.find(v=>v.id===key)):[];
      const feeds=items.map(item=>GPTemplateFeed(item,t));
      const groups=feeds.length?[{id:'group-0000000'+i,title,members:feeds.map(f=>f.id),sort,limit:10,
        mode:i===0?'cards':'list',dedupe:'either',routes:feeds.map(f=>({name:f.title,source:f.id}))}]:[];
      const layout=groups.length?[{id:groups[0].id,full:true}]:[{id:'tools'},{id:'favorites'}];
      return {data:create({layout,feeds,groups,view:{}},tools,title),subtitle,formats:items.map(v=>v.format)};
    });
  }
  const builtins=packs();
  function catalog(){
    content.innerHTML='<div class="deck-catalog">'+builtins.map(({data,subtitle,formats},i)=>{
      let added,full;
      try{added=!plan(state(),data).updated;}catch{full=true;}
      const action=added?t('已添加','Added'):full?t('已满','Full'):t('添加','Add');
      const labels=formats.length?formats:[t('本地','Local')];
      const names=data.feeds.length?data.feeds.map(f=>new URL(f.url).hostname).join(' · '):subtitle;
      return '<section class="deck-pack tone-'+i+'"><div class="deck-art" aria-hidden="true"><div class="deck-mock">'+
        '<div><i></i><i></i><i></i></div><div class="mock-body">'+(i===3?['globe','clock-3','qr-code','braces','gauge','code'].map(s=>icon(s,17)).join(''):
        [0,1,2].map(k=>'<span>'+icon(['globe','box','sparkle'][i],12)+'<i></i><b></b></span>').join(''))+'</div></div>'+
        '<div class="deck-tags">'+[...new Set(labels)].map(s=>'<em>'+s+'</em>').join('')+'</div></div>'+
        '<div class="deck-info"><div><b>'+esc(data.title)+'</b><small title="'+esc(names)+'">'+esc(subtitle)+'</small></div>'+
        '<button class="soft" type="button" data-pack="'+i+'" aria-label="'+action+' '+esc(data.title)+'" title="'+esc(names)+'"'+
        (added||full?' disabled':'')+'>'+icon(added?'check':'plus',14)+action+'</button></div></section>';
    }).join('')+'</div>';
    note(t('添加到当前布局，已有模块保留','Adds to the current layout without removing modules'));
  }
  function review(data){
    const links=data.feeds.map(f=>'<div class="deck-url">'+icon('globe',13)+'<span title="'+esc(f.url)+'">'+esc(f.url)+'</span></div>').join('');
    const routes=data.groups.flatMap(g=>g.routes.map(r=>'<span title="'+esc(g.title)+'">'+esc(r.name)+'</span>')).join('');
    const rules=data.groups.flatMap(g=>[g,...g.routes].map(r=>{
      const terms=[r.source&&caption(data,r.source),r.include&&t('含 ','Include ')+r.include,
        r.exclude&&t('排除 ','Exclude ')+r.exclude].filter(Boolean);
      return terms.length?'<p><b>'+esc(r.name||g.title)+'</b> · '+esc(terms.join(' · '))+'</p>':'';
    })).join('');
    return '<div class="deck-review"><b>'+esc(data.title)+'</b><small>'+summary(data)+'</small>'+map(data)+
      (routes?'<div class="deck-routes">'+routes+'</div>':'')+
      (links?'<section><h3>'+t('数据源地址','Source addresses')+'</h3>'+links+'</section>':'')+
      (rules?'<details class="deck-rules"><summary>'+t('来源与关键词','Sources and keywords')+'</summary>'+rules+'</details>':'')+'</div>';
  }
  function sharing(){
    const current=state(),visible=current.layout.map(m=>m.id);
    const all=[...visible,...[...current.feeds,...current.groups].map(f=>f.id).filter(id=>!visible.includes(id))];
    const title=t('我的工作台','My workspace');
    content.innerHTML='<div class="deck-columns"><section class="deck-controls"><label>'+t('模板名称','Template name')+
      '<input data-name-input maxlength="48" autocomplete="off" value="'+title+'"></label>'+
      '<div class="deck-section">'+t('选择模块','Modules')+'<button class="link" type="button" data-deck="toggle">'+t('全选 / 清空','All / none')+'</button></div>'+
      '<div class="deck-list">'+all.map(id=>'<label>'+glyph(id)+'<span>'+esc(caption(current,id))+'</span>'+
      (visible.includes(id)?'':'<small>'+t('已隐藏','Hidden')+'</small>')+
      '<input type="checkbox" value="'+id+'" data-include'+(visible.includes(id)?' checked':'')+'></label>').join('')+'</div>'+
      '<label class="deck-backup"><input type="checkbox" data-backup>'+t('备份全部模块，保留隐藏状态','Back up all, including hidden modules')+'</label></section>'+
      '<section class="deck-result"></section></div>';
    actions.innerHTML=button('copy',t('复制模板','Copy'),'copy')+button('download',t('导出 JSON','Export JSON'),'download','primary');
    const backup=content.querySelector('[data-backup]');
    const boxes=[...content.querySelectorAll('[data-include]')];
    const toggle=content.querySelector('[data-deck=toggle]');
    const update=()=>{
      const pane=content.querySelector('.deck-result');
      const selected=boxes.filter(b=>b.checked).map(b=>b.value);
      toggle.disabled=backup.checked;
      for(const box of boxes){
        if(backup.checked&&!box.disabled){box.dataset.was=String(box.checked);box.checked=true;}
        if(!backup.checked&&box.disabled)box.checked=box.dataset.was==='true';
        box.disabled=backup.checked;
      }
      pending=null;
      try{
        pending=create(current,tools,content.querySelector('[data-name-input]').value,backup.checked?null:selected);
        pane.innerHTML=review(pending);
        note(pending.feeds.length?t('分享前请核对地址和规则','Check URLs and rules before sharing'):t('不含账号、收藏内容和缓存','No account, bookmarks or cache'));
      }catch(err){pane.textContent='';note(describe(err),true);}
      for(const b of actions.children)b.disabled=!pending;
    };
    toggle.onclick=()=>{
      const on=boxes.some(b=>!b.checked);
      for(const b of boxes)b.checked=on;
      update();
    };
    content.querySelector('.deck-controls').oninput=update;
    update();
  }
  function showPlan(){
    const apply=actions.querySelector('[data-deck=apply]');
    if(apply.dataset.replace!==String(replace)){
      apply.dataset.replace=String(replace);
      apply.innerHTML=icon(replace?'layout-grid':'plus',15)+(replace?t('应用布局','Use layout'):t('一键添加','Add to workspace'));
    }
    if(!pending){apply.disabled=true;return;}
    try{
      const next=plan(state(),pending,replace);
      apply.disabled=!next.updated;
      note(!next.updated?t('已添加，保留本地配置','Already added. Local settings kept.'):
        replace?t('替换显示布局，保留原数据源和分组','Replaces layout only. Sources and groups are kept.'):
        t('保留本地配置，按顺序追加新模块','Keep local settings and append new modules'));
    }catch(err){apply.disabled=true;note(describe(err),true);}
  }
  function importing(){
    replace=false;
    content.innerHTML='<div class="deck-columns"><section class="deck-controls"><input type="file" hidden accept=".json,application/json">'+
      '<button type="button" class="deck-drop" data-deck="browse">'+icon('inbox',26)+t('选择或拖入 JSON 文件','Choose or drop a JSON file')+
      '<small>DevDeck · 256 KiB</small></button><label class="deck-paste">'+t('或粘贴模板','Or paste a template')+
      '<textarea spellcheck="false" autocomplete="off" placeholder=\'{ "format": "devdeck", … }\'></textarea></label>'+
      '<div class="deck-mode"><button type="button" data-mode="append" aria-pressed="true">'+t('追加模块','Append')+'</button>'+
      '<button type="button" data-mode="layout" aria-pressed="false">'+t('套用布局','Use layout')+'</button></div></section>'+
      '<section class="deck-result"></section></div>';
    actions.innerHTML=button('apply',t('一键添加','Add to workspace'),'plus','primary');
    const input=content.querySelector('input'),area=content.querySelector('textarea'),drop=content.querySelector('.deck-drop');
    const pane=content.querySelector('.deck-result');
    const empty='<div class="deck-wait">'+icon('layout-grid',28)+t('模板预览','Template preview')+'</div>';
    let lastText;
    const inspect=(err=null)=>{
      revision++;
      // Keep the current preview and scroll position, but check the latest workspace on every action.
      if(!err&&pending&&area.value===lastText){showPlan();return;}
      lastText=null;
      pending=null;
      pane.innerHTML=empty;
      note(t('仅添加可信模板','Only add trusted templates'));
      try{
        if(err)throw err;
        if(area.value.trim()){
          pending=parse(area.value,tools);
          pane.innerHTML=review(pending);
          lastText=area.value;
        }
      }catch(e){pending=null;note(describe(e),true);}
      showPlan();
    };
    async function file(f){
      if(!f)return;
      area.value='';inspect();
      const version=revision;
      if(f.size>maxBytes)return inspect({code:'large'});
      try{
        const text=await f.text();
        if(revision!==version)return;
        area.value=text;inspect();
      }catch{if(revision===version)inspect({code:'file'});}
    }
    area.maxLength=maxBytes;
    area.oninput=()=>inspect();
    input.onchange=()=>{file(input.files[0]);input.value='';};
    drop.onclick=()=>input.click();
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
    drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');file(e.dataTransfer.files[0]);};
    content.querySelector('.deck-mode').onclick=e=>{
      const mode=e.target.dataset.mode;
      if(!mode)return;
      replace=mode==='layout';
      for(const b of e.currentTarget.children)b.setAttribute('aria-pressed',b.dataset.mode===mode);
      showPlan();
    };
    inspect();
  }
  function show(key){
    tab=key;
    revision++;
    pending=null;
    actions.replaceChildren();
    note();
    for(const b of root.querySelectorAll('[data-pane]')){
      b.setAttribute('aria-selected',b.dataset.pane===key);
      b.tabIndex=b.dataset.pane===key?0:-1;
    }
    content.setAttribute('aria-labelledby','deck-'+key);
    content.scrollTop=0;
    if(key==='packs')catalog();
    if(key==='sources'){
      content.innerHTML='<div class="preset-grid"></div>';
      GPTemplatePicker({grid:content.firstChild,t,status,state,save:commit});
    }
    if(key==='share')sharing();
    if(key==='import')importing();
  }
  async function commit(...args){
    if(busy)throw Error('busy');
    busy=true;
    root.inert=true;
    try{await save(...args);}
    finally{root.inert=false;busy=false;}
  }
  root.onclick=async e=>{
    const b=e.target.closest('button');
    if(!b||busy||b.disabled)return;
    const {pane,deck,pack}=b.dataset;
    if(pane){if(pane!==tab)show(pane);return;}
    if(deck==='copy'||deck==='download'){
      if(!pending)return;
      const text=JSON.stringify(pending);
      try{
        if(deck==='copy')await navigator.clipboard.writeText(text);
        else GPToolbox.save(new Blob([text],{type:'application/json'}),'workspace.json');
        if(tab==='share')note(deck==='copy'?t('模板已复制','Template copied'):t('已导出','Exported'));
      }catch{if(tab==='share')note(deck==='copy'?describe({code:'copy'}):t('导出失败','Export failed'),true);}
      return;
    }
    if(pack===undefined&&deck!=='apply')return;
    const data=pack===undefined?pending:builtins[Number(pack)].data;
    if(!data)return;
    try{
      const next=plan(state(),data,deck==='apply'&&replace);
      if(!next.updated)return;
      await commit(next.layout,next.changed,next.feeds,undefined,next.groups);
      if(modal.open&&root.isConnected){
        if(deck==='apply')showPlan();
        else catalog();
        note(t('已添加到工作台','Added to workspace')+' · '+data.title);
      }
    }catch(err){note(errors[err.code]||t('未能保存，请重试','Could not save. Retry.'),true);}
  };
  root.querySelector('.deck-tabs').onkeydown=e=>{
    const keys=tabs.map(row=>row[0]);
    if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const key=keys[e.key==='Home'?0:e.key==='End'?keys.length-1:(keys.indexOf(tab)+(e.key==='ArrowRight'?1:-1)+keys.length)%keys.length];
    show(key);
    root.querySelector('[data-pane="'+key+'"]').focus();
  };
  modal.addEventListener('close',()=>{revision++;pending=null;root.remove();},{once:true});
  show('packs');
  modal.showModal();
};
