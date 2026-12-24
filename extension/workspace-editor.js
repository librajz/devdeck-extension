'use strict';

// Loaded only when editing. Mutate a detached draft; one storage write commits it.
globalThis.GPWorkspaceEditor=({modal,layout,view,t,save,feeds=[],groups=[],send,focusId,sample})=>{
  const {modules,cards,move,defaults,normalize,rows,definition,isFeed}=GPWorkspace;
  const sources=structuredClone(feeds);
  const aggregates=groups.map(g=>{
    try{return GPFeedGroups.normalize(g,sources);}
    catch{return GPFeedGroups.draft(g.id,t('检查分组','Check group'));}
  });
  const aggregate=id=>aggregates.find(g=>g.id===id);
  const source=id=>sources.find(s=>s.id===id);
  const {esc,icon}=Graphic;
  const tools=GPToolbox.tabs(t),toolIds=tools.map(([id])=>id);
  const metric={};
  for (const {id,rank} of modules.list) if(rank) metric[id]=view[id+'Metric'];
  let draft=structuredClone(layout),selected=draft[0]?.id,busy=false,drag;
  if(focusId && draft.some(entry=>entry.id===focusId))selected=focusId;
  const label=id=>{
    if(aggregate(id))return aggregate(id).title||t('聚合分组','Feed group');
    const data=source(id);
    if(!data)return t(...definition(id).label);
    if(data.title?.trim())return data.title.trim();
    try{return new URL(data.url).hostname || data.kind.toUpperCase();}catch{return data.kind.toUpperCase();}
  };
  const tool=(op,symbol,title,disabled=false)=>'<button type="button" class="tool" data-edit="'+op+
    '" aria-label="'+esc(title)+'" title="'+esc(title)+'"'+(disabled?' disabled':'')+'>'+icon(symbol,16)+'</button>';
  const title=t('自定义工作台','Customize dashboard');
  modal.className='workspace-edit';
  modal.innerHTML='<article><div class="modal-title"><h2 id="modal-title">'+icon('layout-grid',18)+title+'</h2>'+
    tool('close','x',t('关闭','Close'))+'</div><div class="ws-body"><section class="ws-stack"><div class="ws-label">'+
    t('模块顺序','Module order')+'<small>'+t('拖拽排序','Drag to reorder')+'</small></div>'+
    '<div class="ws-order"></div><div class="ws-library"></div></section><section class="ws-config"></section></div>'+
    '<div role="alert" id="validation"></div><footer><button type="button" class="link" data-edit="reset">'+
    icon('rotate-ccw',15)+t('恢复默认','Reset layout')+'</button><button type="button" class="soft" data-edit="close">'+
    t('取消','Cancel')+'</button><button type="button" class="primary" data-edit="save">'+t('保存','Save')+'</button></footer></article>';
  const root=modal.querySelector('article'),order=root.querySelector('.ws-order');
  const config=root.querySelector('.ws-config'),library=root.querySelector('.ws-library');
  const current=()=>draft.find(item=>item.id===selected);
  const report=text=>root.querySelector('#validation').textContent=text;
  function remove(id){
    const owner=aggregates.find(g=>g.members.includes(id));
    if(owner)return report(t('请先从分组中移除该源 · ','Remove this source from group first · ')+owner.title);
    const collection=isFeed(id)?sources:aggregates;
    collection.splice(collection.findIndex(s=>s.id===id),1);
    draft=draft.filter(entry=>entry.id!==id);
    selected=draft[0]?.id;
    root.querySelector('#validation').textContent='';
    paint('select');
  }
  const form=GPFeedForm({t,send,config,rename:renderList,remove});
  const groupForm=GPGroupForm({config,t,sources,label,rename:renderList,remove,report,
    visible:id=>draft.some(item=>item.id===id),
    hide:ids=>{draft=draft.filter(item=>!ids.includes(item.id));renderList();},
    sample:id=>{
      const feed=GPFeeds.normalize(source(id));
      const sig=GPFeeds.signature(feed);
      const preview=form.results().get(id);
      const state=preview?.sig===sig?preview:sample(id);
      if(state?.sig===sig)return {feed,rows:state.rows,compact:state.compact};
    }});
  const cardNames=[['Star','star'],['Fork','git-fork'],[t('仓库','Repos'),'box'],[t('收藏','Saved'),'bookmark']];
  function renderList() {
    order.innerHTML=draft.map(({id,title},i)=>{
      const def=definition(id);
      return '<div class="ws-row" data-id="'+id+'">'+tool('drag','grip-vertical',t('拖拽或按上下键排序 ','Drag or press arrows to move ')+label(id))+
        '<button type="button" data-edit="select" aria-pressed="'+(selected===id)+'">'+icon(def.icon,16)+
        '<span>'+esc(title||label(id))+'</span></button>'+
        tool('up','chevron-up',t('上移','Move up'),!i)+tool('down','chevron-down',t('下移','Move down'),i===draft.length-1)+
        tool('remove','x',t('移除 ','Remove ')+label(id))+'</div>';
    }).join('');
    const available=modules.list.filter(def=>!draft.some(item=>item.id===def.id));
    available.push(...[...sources,...aggregates].filter(s=>!draft.some(entry=>entry.id===s.id)));
    library.innerHTML=available.length?'<div class="ws-label">'+t('添加模块','Add modules')+'</div>'+
      available.map(({id})=>'<button type="button" data-edit="add" data-id="'+id+'">'+icon('plus',14)+'<span>'+esc(label(id))+'</span></button>').join(''):'';
    library.insertAdjacentHTML('beforeend','<div class="ws-label">'+t('新建数据源','New source')+
      '<small>'+sources.length+' / '+GPFeeds.maxSources+'</small></div>'+
      ['rss','json'].map(kind=>'<button type="button" data-edit="source" data-pick="'+kind+'"'+
        (sources.length>=GPFeeds.maxSources?' disabled':'')+'>'+icon('plus',14)+(kind==='rss'?'RSS / Atom':'JSON API')+'</button>').join('')+
      '<button type="button" data-edit="group"'+(!sources.length||aggregates.length>=GPWorkspace.maxGroups?' disabled':'')+
      ' title="'+(!sources.length?t('请先添加数据源','Add a source first'):aggregates.length+' / '+GPWorkspace.maxGroups)+'">'+
      icon('folder',14)+t('聚合分组','Feed group')+'</button>');
  }
  function preview() {
    return '<div class="ws-map" aria-label="'+t('布局预览','Layout preview')+'">'+rows(draft).map(row=>
      '<div>'+row.map(({id})=>'<button type="button" data-edit="select" data-id="'+id+'" aria-pressed="'+(id===selected)+
      '" aria-label="'+esc(label(id))+'" title="'+esc(label(id))+'">'+icon(definition(id).icon,14)+'<i></i></button>').join('')+'</div>').join('')+'</div>';
  }
  function choices(key,caption,options,value) {
    return '<div class="ws-option"><div>'+caption+'</div><div class="ws-picks">'+options.map(([id,name,symbol])=>
      '<button type="button" data-edit="'+key+'" data-pick="'+id+'" aria-pressed="'+
      (Array.isArray(value)?value.includes(id):id===value)+'">'+(symbol?icon(symbol,15):'')+name+'</button>').join('')+'</div></div>';
  }
  function renderConfig(initial) {
    const item=current();
    form.detach();
    config.classList.remove('group-form');
    if(item && source(item.id))return form.open(source(item.id),item);
    if(item && aggregate(item.id))return groupForm.open(aggregate(item.id),item,initial);
    if(!item) {
      config.innerHTML='<div class="ws-blank">'+icon('layout-grid',26)+t('添加模块','Add a module')+'</div>';
      return;
    }
    const {id}=item,def=modules.get(id);
    const fields=[];
    if(id!=='summary') fields.push('<label>'+t('标题','Title')+'<input maxlength="24" autocomplete="off" placeholder="'+
      label(id)+'" value="'+esc(item.title||'')+'"></label>');
    if(!def.full) fields.push(choices('width',t('宽度','Width'),[['auto',t('自动','Auto')],['full',t('整行','Full row')]],item.full?'full':'auto'));
    if(def.rank) fields.push(choices('metric',t('排名依据','Rank by'),[['stars','Star','star'],['forks','Fork','git-fork']],metric[id]));
    if(id==='summary') fields.push(choices('items',t('显示指标','Show metrics'),cards.map((key,i)=>[key,...cardNames[i]]),item.items||cards));
    if(id==='tools') fields.push(choices('items',t('显示工具','Show tools'),tools.map(([key,symbol,name])=>[key,name,symbol]),item.items||toolIds));
    if(id==='favorites'){
      fields.push(choices('sort',t('排序','Sort'),[['recent',t('最近收藏','Recent')],['stars','Star']],item.sort||'recent'));
      fields.push(choices('limit',t('显示数量','Show'),['3','5','10'].map(key=>[key,key]),String(item.limit||3)));
    }
    config.innerHTML='<div class="ws-label">'+icon(def.icon,16)+label(id)+'</div>'+fields.join('')+preview();
  }
  function paint(focus,initial) {
    renderList();
    renderConfig(initial);
    if(focus && selected)order.querySelector('[data-id="'+selected+'"] [data-edit="'+focus+'"]')?.focus();
  }
  function reorder(from,to) {
    if(!move(draft,from,to))return;
    selected=draft[to].id;
    paint('drag');
  }
  root.oninput=e=>{
    root.querySelector('#validation').textContent='';
    if(e.target.tagName!=='INPUT'||e.target.dataset.field||e.target.dataset.groupInput)return;
    current().title=e.target.value;
    order.querySelector('[data-id="'+selected+'"] span').textContent=e.target.value.trim()||label(selected);
  };
  root.onkeydown=e=>{
    if(e.key==='Enter' && !e.isComposing && e.target.tagName==='INPUT'){
      e.preventDefault();
      root.querySelector(e.target.dataset.field?'[data-test]':'[data-edit=save]').click();
    }
  };
  root.onclick=async e=>{
    const button=e.target.closest('[data-edit]');
    if(!button||busy||drag)return;
    const {edit,pick}=button.dataset,id=button.closest('[data-id]')?.dataset.id;
    const index=draft.findIndex(item=>item.id===id);
    const item=current();
    switch(edit){
      case 'close':modal.close();return;
      case 'group': {
        if(!sources.length||aggregates.length>=GPWorkspace.maxGroups)return;
        selected='group-'+crypto.randomUUID();
        const members=sources.filter(f=>draft.some(entry=>entry.id===f.id)).map(f=>f.id);
        const title=t('聚合分组 ','Feed group ')+(aggregates.length+1);
        const group=GPFeedGroups.draft(selected,title,members);
        aggregates.push(group);
        draft.push({id:selected});
        paint();
        order.lastElementChild.scrollIntoView({block:'nearest'});
        config.querySelector('[data-group-input=title]').select();
        return;
      }
      case 'source': {
        if(sources.length>=GPFeeds.maxSources)return;
        selected='feed-'+crypto.randomUUID();
        sources.push({id:selected,kind:pick,url:'',title:'',rules:{},mode:'list',sort:'source',limit:6,minutes:30});
        draft.push({id:selected});
        paint();
        order.lastElementChild.scrollIntoView({block:'nearest'});
        config.querySelector('[data-field=url]').focus({preventScroll:true});
        return;
      }
      case 'save':
        const validated=[],validGroups=[];
        for(const data of sources){
          try{validated.push(GPFeeds.normalize(data));}
          catch(err){
            if(!draft.some(entry=>entry.id===data.id)&&!aggregates.some(g=>g.members.includes(data.id))){
              const previous=feeds.find(feed=>feed.id===data.id);
              if(previous)validated.push(previous);
              continue;
            }
            if(!draft.some(entry=>entry.id===data.id))draft.push({id:data.id});
            selected=data.id;
            paint('select');
            root.querySelector('#validation').textContent=GPFeedPanels.message(err.code,t);
            return;
          }
        }
        for(const group of aggregates){
          try{validGroups.push(GPFeedGroups.normalize(group,validated));}
          catch(err){
            if(!draft.some(entry=>entry.id===group.id))draft.push({id:group.id});
            selected=group.id;
            const section={route:'routes',emptyRoute:'routes',range:'filter',groupLimit:'style',
              terms:group.routes.some(r=>r.include||r.exclude)?'routes':'filter'}[err.code];
            paint('select',section);
            report(GPFeedGroups.message(err.code,t));
            return;
          }
        }
        busy=true;
        root.inert=true;
        try {
          const next=normalize(draft,toolIds,validated,validGroups);
          const changed={};
          for(const entry of next)if(metric[entry.id] && metric[entry.id]!==view[entry.id+'Metric'])
            changed[entry.id+'Metric']=metric[entry.id];
          await save(next,changed,validated,form.results(),validGroups);
          modal.close();
        }catch{
          root.inert=false;busy=false;
          root.querySelector('#validation').textContent=t('保存失败，请重试','Could not save. Retry.');
        }
        return;
      case 'reset':
        draft=defaults();selected=draft[0].id;
        for(const key of Object.keys(metric))metric[key]=view[key+'Metric'];
        break;
      case 'add':draft.push({id});selected=id;break;
      case 'remove':
        if(isFeed(id) && !source(id)?.url && !feeds.some(s=>s.id===id)&&!aggregates.some(g=>g.members.includes(id)))
          sources.splice(sources.findIndex(s=>s.id===id),1);
        if(aggregate(id)&&!groups.some(g=>g.id===id))aggregates.splice(aggregates.findIndex(g=>g.id===id),1);
        draft.splice(index,1);
        if(selected===id)selected=(draft[index]||draft.at(-1))?.id;
        break;
      case 'up':case 'down':reorder(index,index+(edit==='up'?-1:1));return;
      case 'select':selected=id;break;
      case 'width':item.full=pick==='full';break;
      case 'metric':metric[selected]=pick;break;
      case 'limit':item.limit=Number(pick);break;
      case 'sort':item.sort=pick;break;
      case 'items': {
        const values=new Set(item.items||(selected==='summary'?cards:toolIds));
        if(!values.has(pick))values.add(pick);
        else if(values.size>1)values.delete(pick);
        item.items=[...values];break;
      }
      default:return;
    }
    if(['width','items','metric','limit','sort'].includes(edit)){
      renderConfig();
      config.querySelector('[data-edit="'+edit+'"][data-pick="'+pick+'"]')?.focus({preventScroll:true});
    }else paint('select');
  };
  order.onkeydown=e=>{
    if(!e.target.matches('[data-edit=drag]') || !['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
    e.preventDefault();
    const from=draft.findIndex(entry=>entry.id===e.target.closest('.ws-row').dataset.id);
    reorder(from,e.key==='Home'?0:e.key==='End'?draft.length-1:from+(e.key==='ArrowUp'?-1:1));
  };
  // Cache geometry at pointer down. Only transforms change while dragging.
  function frame() {
    const d=drag;
    if(!d)return;
    d.frame=0;
    const scroller=order.parentElement;
    const {top,bottom}=scroller.getBoundingClientRect();
    const speed=d.y<top+24?-10:d.y>bottom-24?10:0;
    const previous=scroller.scrollTop;
    if(speed)scroller.scrollTop+=speed;
    const delta=d.y-d.start+scroller.scrollTop-d.scroll;
    const target=Math.max(0,Math.min(d.rows.length-1,d.from+Math.round(delta/d.step)));
    d.rows[d.from].style.transform='translateY('+delta+'px)';
    if(target!==d.to) {
      d.to=target;
      d.rows.forEach((row,i)=>{
        if(i!==d.from)row.style.transform='translateY('+(i<d.from && i>=target?d.step:i>d.from && i<=target?-d.step:0)+'px)';
      });
    }
    if(scroller.scrollTop!==previous)d.frame=requestAnimationFrame(frame);
  }
  function finish(apply) {
    if(!drag)return;
    const {from,to,frame:pending,rows}=drag;
    cancelAnimationFrame(pending);
    drag=null;
    order.classList.remove('moving');
    for (const row of rows) {row.style.transform='';row.classList.remove('picked');}
    if(apply)reorder(from,to);
  }
  order.onpointerdown=e=>{
    const grip=e.target.closest('[data-edit=drag]');
    if(!grip||e.button!==0||drag||draft.length<2)return;
    const rows=[...order.children],row=grip.closest('.ws-row'),from=rows.indexOf(row);
    const step=rows[1].offsetTop-rows[0].offsetTop;
    if(!step)return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,from,to:from,rows,step,start:e.clientY,y:e.clientY,scroll:order.parentElement.scrollTop,frame:0};
    order.classList.add('moving');
    row.classList.add('picked');
  };
  order.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    drag.y=e.clientY;
    if(!drag.frame)drag.frame=requestAnimationFrame(frame);
  };
  order.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    drag.y=e.clientY;
    cancelAnimationFrame(drag.frame);
    frame();
    finish(true);
  };
  order.onpointercancel=order.onlostpointercapture=e=>{if(drag?.id===e.pointerId)finish(false);};
  const cancel=e=>{
    if(busy||drag){e.preventDefault();finish(false);}
  };
  modal.addEventListener('cancel',cancel);
  modal.addEventListener('close',()=>{
    form.detach();
    finish(false);
    modal.removeEventListener('cancel',cancel);
    root.remove();
  },{once:true});
  paint();
  modal.showModal();
};
