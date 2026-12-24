'use strict';

// Public presets are copied into editable local modules only on explicit selection.
globalThis.GPTemplates=Object.freeze([
  {"id":"hn","title":"Hacker News · 首页","format":"RSS","url":"https://hnrss.org/frontpage","minutes":30,"rules":{}},
  {"id":"sspai","title":"少数派","format":"RSS","url":"https://sspai.com/feed","minutes":60,"rules":{}},
  {"id":"ithome","title":"IT之家","format":"RSS","url":"https://www.ithome.com/rss/","minutes":30,"rules":{}},
  {"id":"v2ex","title":"V2EX · 最新主题","format":"Atom","url":"https://www.v2ex.com/index.xml","minutes":30,"rules":{}},
  {"id":"vue","title":"Vue · 版本发布","format":"Atom","url":"https://github.com/vuejs/core/releases.atom","minutes":180,"rules":{}},
  {"id":"vscode","title":"VS Code · 版本发布","format":"Atom","url":"https://github.com/microsoft/vscode/releases.atom","minutes":180,"rules":{}},
  {"id":"dev","title":"DEV · 热门文章","format":"JSON","url":"https://dev.to/api/articles?top=1&per_page=10","minutes":60,"rules":{"title":"title","link":"url","summary":"description","value":"positive_reactions_count","date":"published_at"}},
  {"id":"hnpoints","title":"Hacker News · 热度","format":"JSON","url":"https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=12","minutes":30,"rules":{"items":"hits","title":"title","link":"url","summary":"author","value":"points","date":"created_at"}},
  {"id":"node","title":"Node.js · 版本发布","format":"JSON","url":"https://api.github.com/repos/nodejs/node/releases?per_page=6","minutes":180,"rules":{"title":"tag_name","link":"html_url","date":"published_at","summary":"name"}}
]);

globalThis.GPTemplatePicker=({modal,t,state,save})=>{
  const {icon,esc}=Graphic;
  const english={hn:'Hacker News · Front page',sspai:'SSPAI',ithome:'IT Home',v2ex:'V2EX · Latest',
    vue:'Vue · Releases',vscode:'VS Code · Releases',dev:'DEV · Popular',hnpoints:'Hacker News · Points',node:'Node.js · Releases'};
  const title=item=>t(item.title,english[item.id]);
  function match(item) {
    const {layout,feeds}=state();
    const same=feeds.filter(f=>f.url===item.url);
    const active=same.find(f=>layout.some(m=>m.id===f.id));
    return {source:active||same[0],added:!!active,full:!same.length&&feeds.length>=GPFeeds.maxSources};
  }
  modal.className='templates';
  modal.innerHTML='<article><div class="modal-title"><h2 id="modal-title">'+icon('layout-grid',18)+
    t('数据源模板','Source templates')+'</h2><button class="tool" data-action="close" aria-label="'+
    t('关闭','Close')+'">'+icon('x',17)+'</button></div><div class="preset-grid"></div>'+
    '<div role="status" id="validation"></div></article>';
  const grid=modal.querySelector('.preset-grid'),status=modal.querySelector('#validation');
  let busy=false;
  function render(){
    grid.innerHTML=GPTemplates.map(item=>{
      const {source,added,full}=match(item);
      const permission=['hn','ithome','v2ex'].includes(item.id)?t('可能需授权','May ask access')+' · ':'';
      const action=added?t('已添加','Added'):full?t('已满','Full'):source?t('恢复','Restore'):t('添加','Add');
      return '<button type="button" class="preset" data-template="'+item.id+'" data-format="'+item.format+'" '+
        'aria-label="'+esc(action+' '+title(item))+'" title="'+esc(item.url)+'"'+(added||full?' disabled':'')+'>'+
        '<span><em>'+item.format+'</em><small>'+permission+item.minutes+' min</small></span><b>'+esc(title(item))+'</b>'+
        '<span><small>'+esc(new URL(item.url).hostname)+'</small><i>'+icon(added?'check':'plus',14)+action+'</i></span></button>';
    }).join('');
    if(state().feeds.length>=GPFeeds.maxSources)status.textContent=t('已达 12 个源，可在自定义中移除','12 sources saved. Manage them in Customize.');
  }
  grid.onclick=async e=>{
    const button=e.target.closest('[data-template]');
    if(!button||busy||button.disabled)return;
    const item=GPTemplates.find(p=>p.id===button.dataset.template);
    const {source,added,full}=match(item);
    if(added||full)return render();
    busy=true;
    button.disabled=true;
    status.textContent='';
    try{
      const {layout,feeds}=state();
      const feed=source||GPFeeds.normalize({...item,id:'feed-'+crypto.randomUUID(),title:title(item),
        kind:item.format==='JSON'?'json':'rss'});
      await save([...layout,{id:feed.id}],{},source?feeds:[...feeds,feed]);
      if(grid.isConnected&&modal.open){
        render();
        status.textContent=t('已添加到工作台','Added to dashboard')+' · '+title(item);
        grid.querySelector('button:enabled')?.focus({preventScroll:true});
      }
    }catch{
      button.disabled=false;
      status.textContent=t('未能保存，请重试','Could not save. Retry.');
    }finally{busy=false;}
  };
  render();
  modal.showModal();
};
