'use strict';

globalThis.GPGroupPanels=({states,t,clock})=>{
  const {icon,esc}=Graphic;
  const {content,message,prompt}=GPFeedPanels;
  const views=new Map(),dirty=new Set();
  let frame;
  const tool=(action,symbol,title,disabled=false)=>'<button type="button" class="tool" data-feed="'+action+
    '" title="'+title+'" aria-label="'+title+'"'+(disabled?' disabled':'')+'>'+icon(symbol,15)+'</button>';
  function draw(view){
    const {group,route}=view;
    const root=document.getElementById(group.id);
    if(!root)return;
    const members=group.members.map(id=>states.get(id)).filter(Boolean);
    const busy=members.some(s=>s.loading);
    const bad=members.filter(s=>s.error);
    const available=members.filter(s=>s.rows);
    const rows=view.project(states,route,clock());
    // Preserve the list, scroll position and focus when only the refresh button changed.
    if(rows.length&&view.visible===rows&&!bad.length&&!root.querySelector('.group-status')&&root.querySelector('.feed-rows')){
      root.querySelector('[data-feed="refresh"]').disabled=busy;
      return;
    }
    view.visible=rows;
    const tabs=group.routes.length?'<div class="group-tabs">'+
      [t('全部','All'),...group.routes.map(r=>r.name),t('其他','Other')].map((label,i)=>
        '<button type="button" data-route="'+(i-1)+'" aria-pressed="'+(route===i-1)+'" title="'+esc(label)+'">'+esc(label)+'</button>').join('')+'</div>':'';
    const errors=bad.map(s=>{
      const grant=['network','permission'].includes(s.error)?prompt(s.feed,t):'';
      return '<div class="group-issue" data-member="'+s.feed.id+'"><span>'+esc(s.feed.title||new URL(s.feed.url).hostname)+
        ' · '+message(s.error,t)+(s.rows?t(' · 已缓存',' · Cached'):'')+'</span>'+grant+'</div>';
    }).join('');
    const status=bad.length?'<details class="group-status"'+(root.querySelector('details[open]')?' open':'')+
      '><summary>'+bad.length+t(' 个源未更新',' sources not updated')+'</summary>'+errors+'</details>':'';
    const value=available.length+'/'+group.members.length+t(' 源',' sources');
    const scroll=root.querySelector('.group-tabs')?.scrollLeft||0;
    const focus=root.contains(document.activeElement)?document.activeElement?.dataset.route:undefined;
    root.innerHTML='<div class="ws-head"><h2 title="'+esc(group.title)+'">'+icon('folder',17)+'<span>'+
      esc(group.title)+'</span></h2><small>'+value+'</small>'+
      tool('refresh','refresh-cw',t('刷新分组','Refresh group'),busy)+tool('edit','pencil',t('编辑分组','Edit group'))+'</div>'+
      tabs+status+(rows.length?content(group,rows,t):'<div class="feed-empty">'+
      (busy?t('加载中…','Loading…'):available.length?t('暂无匹配内容','No matches'):t('暂无数据','No data'))+'</div>');
    if(tabs){
      root.querySelector('.group-tabs').scrollLeft=scroll;
      if(focus!==undefined)root.querySelector('[data-route="'+Number(focus)+'"]')?.focus({preventScroll:true});
    }
  }
  function flush(){
    frame=0;
    const start=performance.now();
    for(const id of dirty){
      dirty.delete(id);
      const view=views.get(id);
      if(view)draw(view);
      if(performance.now()-start>=6)break;
    }
    if(dirty.size)frame=requestAnimationFrame(flush);
  }
  function queue(id){
    dirty.add(id);
    if(!frame)frame=requestAnimationFrame(flush);
  }
  function update(member){
    for(const {group} of views.values())if(group.members.includes(member))queue(group.id);
  }
  function mount(groups){
    const active=new Set();
    for(const group of groups){
      active.add(group.id);
      const old=views.get(group.id);
      const sig=JSON.stringify(group);
      if(old?.sig!==sig)views.set(group.id,{group,route:-1,sig,project:GPFeedGroups.projector(group)});
      if(old?.sig!==sig||!document.getElementById(group.id)?.firstChild)queue(group.id);
    }
    for(const id of views.keys())if(!active.has(id))views.delete(id);
  }
  function select(id,index){
    const view=views.get(id);
    if(!view||!Number.isInteger(index)||index< -1||index>view.group.routes.length)return;
    if(view.route===index&&!view.group.hours)return;
    view.route=index;
    queue(id);
  }
  function clear(){
    cancelAnimationFrame(frame);
    frame=0;
    views.clear();dirty.clear();
  }
  return {mount,select,update,clear,members:id=>views.get(id)?.group.members};
};
