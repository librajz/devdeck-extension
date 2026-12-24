'use strict';

// All edits belong to the workspace draft. Previewing a group never starts a request.
globalThis.GPGroupForm=({config,t,sources,label,rename,remove,hide,visible,sample,report})=>{
  const {icon,esc}=Graphic;
  let group,entry,tab,index;
  const tabs=[['members',t('来源','Sources')],['filter',t('过滤','Filter')],['routes',t('路由','Routes')],['style',t('展示','View')]];
  const button=(action,value,text,selected,disabled=false)=>'<button type="button" data-g="'+action+
    '" data-key="'+value+'"'+(selected==null?'':' aria-pressed="'+selected+'"')+(disabled?' disabled':'')+'>'+text+'</button>';
  const choices=(caption,key,options,value)=>'<div class="ws-option">'+(caption?'<div>'+caption+'</div>':'')+
    '<div class="ws-picks">'+options.map(([id,text])=>button(key,id,text,id===value)).join('')+'</div></div>';
  const input=(title,key,value,placeholder,max=160,type='text')=>'<label>'+title+'<input data-group-input="'+key+
    '" type="'+type+'" autocomplete="off" maxlength="'+max+'" placeholder="'+esc(placeholder)+'" value="'+esc(value??'')+'"></label>';
  const arrow=(direction,disabled)=>button('move',direction,icon(direction<0?'chevron-up':'chevron-down',14)+
    '<span class="group-sr">'+(direction<0?t('上移','Up'):t('下移','Down'))+'</span>',null,disabled);
  function members(){
    const ids=group.members.concat(sources.filter(f=>!group.members.includes(f.id)).map(f=>f.id));
    return input(t('分组名称','Group name'),'title',group.title,t('如 开发动态','e.g. Developer news'),40)+
      '<div class="feed-rule-title">'+t('选择来源','Select sources')+'<small>'+group.members.length+' / '+sources.length+'</small></div>'+
      '<div class="group-sources">'+ids.map(id=>{
        const i=group.members.indexOf(id),name=esc(label(id)),on=i>=0;
        return '<div data-source-id="'+id+'">'+button('member',id,'<i>'+(on?icon('check',13):'')+'</i><span title="'+name+'">'+
          name+'</span>',on)+(on?arrow(-1,!i)+arrow(1,i===group.members.length-1):'')+'</div>';
      }).join('')+'</div>'+
      (group.members.some(visible)?button('hide','',t('隐藏成员的独立模块','Hide member panels')):'')+
      '<small class="feed-example">'+t('沿用各源的刷新间隔，隐藏独立模块不影响聚合。','Each source keeps its schedule, even when hidden.')+'</small>';
  }
  const condition=rule=>choices(t('匹配字段','Field'),'field',[
    ['text',t('标题与摘要','Both')],['title',t('标题','Title')],['summary',t('摘要','Summary')],['host',t('链接域名','Host')]],rule.field)+
    choices('', 'match',[['any',t('包含任一词','Any term')],['all',t('包含全部词','All terms')]],rule.match)+
    input(t('包含','Include'),'include',rule.include,t('逗号分隔，留空不限','Comma-separated, optional'))+
    input(t('排除任一词','Exclude any'),'exclude',rule.exclude,t('如 广告, 招聘','e.g. ads, jobs'));
  function filters(){
    return condition(group)+'<div class="feed-fields">'+input(t('最低数值','Minimum value'),'min',group.min,t('不限','Any'),16,'number')+
      input(t('最近几小时','Past hours'),'hours',group.hours||'',t('不限','Any'),4,'number')+'</div>'+
      '<small class="feed-example">'+t('先过滤再分流。每栏最多 12 个词。','Filters run before routing. Up to 12 terms per field.')+'</small>';
  }
  function routes(){
    const rule=group.routes[index];
    return choices('', 'routing',[['multi',t('匹配多条','All matches')],['first',t('仅首个匹配','First match')]],group.routing)+
      '<div class="group-tabs">'+group.routes.map((r,i)=>button('route',i,esc(r.name||t('未命名','Untitled')),i===index)).join('')+
      button('new','',icon('plus',13)+t('添加路由','Add route'),null,group.routes.length>=GPFeedGroups.maxRoutes)+'</div>'+
      (rule?'<div class="route-edit">'+input(t('标签名称','Tab name'),'name',rule.name,t('如 前端','e.g. Web'),24)+
      arrow(-1,!index)+arrow(1,index===group.routes.length-1)+button('deleteRoute','',icon('trash',15)+
        '<span class="group-sr">'+t('删除路由','Remove route')+'</span>')+'</div>'+
      '<div class="group-tabs">'+button('source','',t('所有来源','All sources'),!rule.source)+
        group.members.map(id=>button('source',id,esc(label(id)),rule.source===id)).join('')+'</div>'+condition(rule):
        '<div class="group-help">'+icon('folder',23)+t('按来源或关键词分流为标签，未匹配的内容归入「其他」。',
          'Route by source or terms. Unmatched items appear under Other.')+'</div>');
  }
  function style(){
    const toggle=(key,title,yes,no,value)=>choices(title,key,[['yes',yes],['no',no]],value?'yes':'no');
    return choices(t('排序','Sort'),'sort',[['date',t('时间最新','Newest')],['value',t('数值最高','Highest')],
      ['source',t('来源顺序','By source')],['mix',t('交替排列','Interleave')]],group.sort)+
      choices(t('去重 · 保留排序靠前的一条','Deduplicate · keep first'),'dedupe',[
        ['link',t('链接','Link')],['title',t('标题','Title')],['either',t('任一相同','Either')],['none',t('关闭','Off')]],group.dedupe)+
      choices(t('展示方式','View'),'mode',[['list',t('列表','List')],['cards',t('卡片','Cards')]],group.mode)+
      '<div class="feed-fields">'+toggle('full',t('宽度','Width'),t('整行','Full'),t('自动','Auto'),entry.full)+
      toggle('showSource',t('来源标签','Source label'),t('显示','Show'),t('隐藏','Hide'),group.showSource)+'</div>'+
      input(t('显示条数','Items'),'limit',group.limit,'1–50',2,'number');
  }
  function preview(){
    const out=config.querySelector('.source-preview');
    try{
      const saved=GPFeedGroups.normalize(group,sources);
      const states=new Map();
      for(const id of saved.members){
        const state=sample(id);
        if(state?.rows&&!state.compact)states.set(id,state);
      }
      if(!states.size){out.textContent=t('暂无样本，请先预览数据源或保存后查看','No samples. Preview a source or save first.');return;}
      const rows=GPFeedGroups.merge(saved,states,tab==='routes'?index:-1);
      out.innerHTML='<div class="group-sample">'+states.size+'/'+saved.members.length+t(' 个源 · 最多预览 3 条',' sources · up to 3 samples')+'</div>'+
        GPFeedPanels.content(saved,rows.slice(0,3),t);
    }catch(err){out.textContent=GPFeedGroups.message(err.code,t);}
    out.scrollIntoView({block:'nearest'});
  }
  function draw(){
    config.innerHTML='<div class="ws-label">'+icon('folder',16)+t('聚合分组','Feed group')+
      '<button type="button" class="tool" data-g="delete" data-delete aria-label="'+t('删除分组','Delete group')+'">'+icon('trash',15)+'</button></div>'+
      '<div class="ws-picks feed-tabs">'+tabs.map(([key,name])=>button('tab',key,name,key===tab)).join('')+'</div>'+
      ({members,filter:filters,routes,style})[tab]()+button('preview','',t('预览已有数据','Preview loaded data'))+
      '<div role="status" class="source-preview"></div>';
  }
  function open(data,item,initial='members'){
    group=data;entry=item;tab=initial;index=0;
    config.classList.add('feed-form','group-form');
    config.scrollTop=0;
    draw();
    config.oninput=e=>{
      const key=e.target.dataset.groupInput;
      if(!key)return;
      const rule=tab==='routes'?group.routes[index]:group;
      rule[key]=e.target.value;
      if(key==='title')rename();
      if(key==='name')config.querySelector('[data-g=route][aria-pressed=true]').textContent=rule.name||t('未命名','Untitled');
      config.querySelector('.source-preview').textContent='';
    };
    config.onclick=e=>{
      const b=e.target.closest('[data-g]');
      if(!b||b.disabled)return;
      report('');
      const {g,key}=b.dataset;
      const rule=group.routes[index];
      switch(g){
        case 'preview':return preview();
        case 'delete':
          if(b.dataset.delete==='confirm')return remove(group.id);
          b.dataset.delete='confirm';b.textContent=t('确认删除','Confirm deletion');return;
        case 'tab':tab=key;config.scrollTop=0;break;
        case 'member':
          if(group.members.includes(key)){
            if(group.routes.some(route=>route.source===key))return report(t('请先修改引用此来源的路由','Update routes using this source first'));
            group.members=group.members.filter(id=>id!==key);
          }else group.members.push(key);
          break;
        case 'hide':hide(group.members);break;
        case 'route':index=Number(key);break;
        case 'new':
          if(group.routes.length>=GPFeedGroups.maxRoutes)return;
          index=group.routes.push({name:'',field:'text',match:'any',include:'',exclude:'',source:''})-1;break;
        case 'move': {
          if(tab==='members'){
            const from=group.members.indexOf(b.closest('[data-source-id]').dataset.sourceId);
            GPWorkspace.move(group.members,from,from+Number(key));
          }else if(GPWorkspace.move(group.routes,index,index+Number(key)))index+=Number(key);
          break;
        }
        case 'deleteRoute':group.routes.splice(index,1);index=Math.max(0,index-1);break;
        case 'full':entry.full=key==='yes';break;
        case 'showSource':group.showSource=key==='yes';break;
        case 'routing':group.routing=key;break;
        default:(tab==='routes'?rule:group)[g]=key;
      }
      draw();
      if(g==='new')config.querySelector('[data-group-input=name]').focus();
      else if(g==='route'||g==='move'&&tab==='routes')config.querySelector('[data-g=route][aria-pressed=true]')?.scrollIntoView({block:'nearest'});
      else config.querySelector('[data-g="'+g+'"][data-key="'+key+'"]')?.focus({preventScroll:true});
    };
  }
  return {open};
};
