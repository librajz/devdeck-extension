'use strict';
(() => {
  const {keys,plan,clean,metrics,days,languages,matches} = GP;
  const {esc,icon,compact,platform,avatar,spark} = Graphic;
  const $ = selector => document.querySelector(selector);
  const modal = $('#modal');
  const storage = globalThis.chrome?.storage?.local;
  const panels = {};
  const colors = ['#13af81','#1677ff','#8162e9','#f39a22'];
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  let settings,view,words,folders,favorites;
  let query = '', remote = '', local = '', filterOpen = false;
  let listPage=1;
  const boardPage={top:1,watch:1};
  const partialOpen=new Set();
  const boardLimit=area=>settings[area+'Count'];
  const narrow=matchMedia('(max-width: 1120px)');
  const phone=matchMedia('(max-width: 600px)');
  let openFavorites = true, activeModal, timer, toastTimer;
  const hot=new Map(), requests=new Map();
  let rollover,renderedDay,live,epoch=0;
  let appReady = false;
  let releaseInfo;
  const verified=new Map();
  const t = (zh,en) => settings.uiLang === 'en' ? en : zh;
  const ids=(s=settings)=>GP.categoryIds(s.rules);
  const category = (id,s=settings) => ({all:t('全部','All'),android:'Android',ios:'iOS',web:'Web',
    linux:'Linux',tools:t('工具','Tools'),ai:'AI'})[id] || s.rules.find(r=>r.id===id)?.name || '—';
  const label = id => ({stars:'Star',forks:'Fork',daily:t('今日','Day'),weekly:t('本周','Week'),
    monthly:t('本月','Month'),all:t('总榜','All time')})[id];
  const titles = () => ({overview:t('总览','Overview'),apps:t('应用','Apps'),
    favorites:t('收藏','Favorites'),keywords:t('关注关键词','Keywords')});
  const folderName = name => name==='未分类' ? t('未分类','Unsorted') : name;
  const actions = {
    list:'list',apps:'apps',top:'top',watch:'watch'
  };
  const activeArea = () => view.nav==='apps' ? 'apps':'list';
  const visible = () => view.nav==='overview' ? ['top','watch','list'] : view.nav==='apps' ? ['apps'] : [];
  const attrs = (key,val) => ' data-'+key+'="'+esc(val)+'"';
  function button(action,body,title,cls='',value='',extra='') {
    return '<button type="button" class="'+cls+'" data-action="'+action+'"'+attrs('value',value)+
      ' title="'+esc(title)+'" aria-label="'+esc(title)+'"'+extra+'>'+body+'</button>';
  }
  const tool = (action,symbol,title,value='',cls='') => button(action,icon(symbol),title,'tool '+cls,value);
  const selected = yes => yes ? ' selected' : '';
  function notice(message) {
    clearTimeout(toastTimer);
    if (modal.open) {
      const status=$('#validation');
      status.style.color='var(--muted)';
      status.textContent=message;
      toastTimer=setTimeout(()=>{status.textContent='';status.style.color='';},3200);
      return;
    }
    $('#toast').innerHTML=icon('info',16)+'<span>'+esc(message)+'</span>';
    $('#toast').hidden = false;
    toastTimer = setTimeout(()=>$('#toast').hidden=true,3200);
  }
  async function send(type,params={}) {
    let res;
    try { res=await chrome.runtime.sendMessage({type,...params}); }
    catch { throw {code:'worker'}; }
    if (!res?.ok) throw res || {code:'worker'};
    return res.value;
  }
  function errorText(err) {
    const code = err?.code || err?.warning;
    const time = err?.until ? new Date(err.until).toLocaleTimeString(settings.uiLang,{hour12:false}) : '';
    return ({
      rate:t('请求受限，'+time+' 后重试','Rate limit reached. Retry after '+time),
      auth:t('Token 已失效，请在设置中更新或移除','Update or remove your GitHub token in Settings'),
      denied:t('GitHub 拒绝访问，请检查权限','Access denied. Check permissions'),
      query:t('搜索条件无效，请修改关键词或限定符','Check search terms and qualifiers'),
      timeout:t('连接超时','Request timed out'),network:t('无法连接 GitHub','Cannot reach GitHub'),
      server:t('GitHub 暂时不可用','GitHub unavailable'),format:t('GitHub 数据格式异常','Unexpected response'),
      storage:t('本地存储失败，请清理缓存或检查可用空间','Storage error. Clear cache or check free space'),
      worker:t('扩展已更新，请重新打开标签页','Reload this tab to reconnect to the extension'),
      partial:t('搜索结果不完整','Search results incomplete'),
      'events-lag':t('事件榜采集延迟，请稍后刷新','Event feed delayed. Refresh later'),
      'catalog-pending':t('关键词索引生成中，请稍后刷新','Keyword index is being prepared. Refresh later'),
      'catalog-budget':t('关键词索引超出免费资源预算','Keyword index exceeds its free resource budget'),
      'catalog-changed':t('索引已更新，请刷新','The index changed. Refresh to retry'),
      incomplete:t('部分新增记录无法查全，已按可用快照补充','Incomplete timestamps. Available snapshots were used.'),
      changed:t('设置已更新，请重试','Settings changed. Retry')
    })[code] || t('暂时无法获取数据','Unable to load data');
  }
  function persistView() {
    return storage.set({[keys.view]:view}).catch(()=>notice(errorText({code:'storage'})));
  }
  function theme() {
    document.documentElement.dataset.theme = settings.theme==='auto' ? (systemTheme.matches ? 'dark':'light') : settings.theme;
    document.documentElement.lang = settings.uiLang;

    document.body.dataset.density=view.density;
    document.body.classList.toggle('collapsed',view.collapsed);
  }
  function folderCount(name) {
    return favorites.filter(item=>item.category===name).length;
  }
  function sidebar() {
    const nav=titles();
    const line=(id,symbol,open)=>'<div class="navline'+selected(view.nav===id)+'">'+
      button('nav',icon(symbol,18)+'<span>'+nav[id]+'</span>',nav[id],'nav',id,
        view.nav===id?' aria-current="page"':'')+
      (open===undefined?'':button('expand',icon(open?'chevron-up':'chevron-down',15),
        (open?t('收起','Collapse '):t('展开','Expand '))+nav[id],'expand',id,' aria-expanded="'+open+'"'))+'</div>';
    const add=t('新建收藏夹','New folder');
    const expanded=narrow.matches?document.body.classList.contains('show-nav'):!view.collapsed;
    const drawerTitle=expanded?t('收起导航','Collapse navigation'):t('展开导航','Expand navigation');
    const utilities=GPToolbox.tabs(t);
    $('#sidebar').innerHTML='<nav>'+line('overview','house')+line('apps','layout-grid')+
      '<hr>'+line('favorites','bookmark',openFavorites)+
      (openFavorites?'<div class="sub folders">'+folders.map(f=>button('folder',icon('folder',16)+
        '<span>'+esc(folderName(f))+'</span><small>'+folderCount(f)+'</small>',folderName(f),
        'subitem'+selected(view.nav==='favorites' && view.favoriteCategory===f),f)).join('')+
        button('new-folder',icon('plus',16)+add,add,'subitem new')+'</div>':'')+
      '<hr><div class="utilities"><strong>'+t('快捷工具','Quick tools')+'</strong>'+
      utilities.map(([id,symbol,title])=>button('utility',icon(symbol,17)+'<span>'+title+'</span>',title,'nav',id)).join('')+
      '</div></nav><div class="nav-bottom">'+button('drawer',icon('panel-left',18)+'<span>'+drawerTitle+'</span>',drawerTitle,'nav drawer','',
        ' aria-expanded="'+expanded+'" aria-controls="sidebar"')+'</div>';
    $('#mobile-nav').innerHTML=button('drawer',icon('menu',18)+t('导航','Menu'),t('打开导航','Open navigation'),'drawer','',
      ' aria-expanded="'+expanded+'" aria-controls="sidebar"')+
      utilities.slice(0,3).map(([id,symbol,title])=>button('utility',icon(symbol,17)+
        (id==='time'?t('时间转换','Time'):title),title,'',id)).join('');
    $('#sidebar').inert=narrow.matches && !document.body.classList.contains('show-nav');
  }
  function toggleNavigation(open) {
    document.body.classList.toggle('show-nav',open);
    $('#sidebar').inert=narrow.matches && !open;
    $('main').inert=open;
    sidebar();
    if (open) $('#sidebar .nav').focus();
  }
  const settingsTitle=()=>releaseInfo?.available?t('有新版本 · 设置','Update available · Settings'):t('设置','Settings');
  function bar() {
    const ph=view.nav==='favorites'?t('筛选收藏','Filter favorites'):phone.matches?t('搜索仓库','Search repos'):
      t('筛选仓库，回车搜索 GitHub','Filter or press Enter to search GitHub');
    const dark=document.documentElement.dataset.theme==='dark';
    const lightText=dark?t('切换为浅色','Use light theme'):t('切换为深色','Use dark theme');
    const refreshText=t('刷新','Refresh');
    $('#bar').innerHTML=button('nav',icon('github',30,'brand')+'<b>GitPulse</b>','GitPulse · '+titles().overview,'brand','overview')+
      '<form id="search" role="search">'+icon('search',17)+'<input id="q" type="search" maxlength="80" value="'+esc(query)+
      '" aria-label="'+ph+'" placeholder="'+ph+'" autocomplete="off"><kbd>/</kbd></form>'+
      '<div class="tools"><span id="status" role="status"></span>'+
      button('refresh',icon('refresh-cw',15)+'<span>'+refreshText+'</span>',t('刷新数据','Refresh data'),'primary refresh')+
      '<i></i>'+densityMenu()+tool('theme',dark?'sun':'moon',lightText)+tool('settings','settings',settingsTitle(),'',
        releaseInfo?.available?'has-update':'')+'</div>';
  }
  function densityMenu() {
    const options={compact:t('紧凑','Compact'),standard:t('标准','Standard'),roomy:t('宽松','Comfortable')};
    const title=t('行距','Row spacing');
    return '<div class="density">'+button('density',icon('list'),title,'tool','',' aria-expanded="false" aria-controls="density-menu"')+
      '<div id="density-menu" role="group" aria-label="'+title+'" hidden>'+Object.entries(options).map(([key,name])=>
        button('set-density',name+(key===view.density?icon('check',16):''),name,selected(key===view.density),key,
          ' aria-pressed="'+(key===view.density)+'"')).join('')+'</div></div>';
  }
  function toggleDensity(open) {
    const menu=$('#density-menu');
    if (!menu) return;
    menu.hidden=!open;
    $('.density > .tool').setAttribute('aria-expanded',String(open));
    if (open) menu.querySelector('.selected')?.focus();
  }
  function segmented(area,field,ids,describe,cls='') {
    return '<div class="segments '+cls+'">'+ids.map(id=>{
      const yes = view[area+field]===id && !(field==='Category' && remote);
      const content = field==='Metric' ? icon(id==='stars'?'star':'git-fork',15) :
        field==='Category' ? '<span class="'+id+'">'+platform(id,17)+'</span>' : '';
      return button('choose',content+'<b>'+esc(describe(id))+'</b>',describe(id),selected(yes),id,
        attrs('field',field)+attrs('area',area)+' aria-pressed="'+yes+'"');
    }).join('')+'</div>';
  }

  let wordDraft=null,editingWords=false,writingWords=false;
  function chipRow() {
    const chip=(w,title)=>button('word',esc(title),title,'chip'+selected(w===view.watchKeyword),w,
      ' aria-pressed="'+(w===view.watchKeyword)+'"');
    const chips=words.map(w=>'<span class="word">'+chip(w,w)+
      (editingWords?tool('delete-word','x',t('删除 ','Delete ')+w,w,'remove-word'):'')+'</span>').join('');
    const add=wordDraft!==null?'<input id="word-input" maxlength="80" autocomplete="off" aria-label="'+t('关键词','Keyword')+
      '" placeholder="'+t('关键词','Keyword')+'" value="'+esc(wordDraft)+'">':
      words.length<12?button('new-word',icon('plus',14),t('添加关键词','Add keyword'),'chip new-word'):'';
    const edit=words.length?button('edit-word',icon(editingWords?'check':'pencil',15),
      editingWords?t('完成','Done'):t('修改关键词','Edit keywords'),'tool'+(editingWords?' marked':''),'',
      ' aria-pressed="'+editingWords+'"'):'';
    return '<div class="chips'+(editingWords?' editing':'')+'">'+chip('',t('全部','All'))+chips+
      '</div><div class="word-actions">'+add+edit+'</div>';
  }
  function paintWords() {
    const row=$('.watch .board-meta');
    if (!row) return;
    const left=row.querySelector('.chips')?.scrollLeft||0;
    row.innerHTML=chipRow();
    if (editingWords) row.querySelector('.chips').scrollLeft=left;
    else revealWord();
    if (wordDraft!==null) $('#word-input').focus({preventScroll:true});
  }
  async function updateWords(remove='') {
    if (writingWords || (!remove && wordDraft===null)) return;
    const name=clean(wordDraft);
    wordDraft=null;
    if (!remove && (!name || words.some(w=>w.toLowerCase()===name.toLowerCase()))) {
      if (name) notice(t('关键词已存在','Duplicate keyword'));
      return paintWords();
    }
    const next=remove?words.filter(w=>w!==remove):[...words,name];
    if (next.length>12) return paintWords();
    writingWords=true;
    try {
      await storage.set({[keys.watch]:next});
      words=next;
      if (!words.length) editingWords=false;
      if (remove===view.watchKeyword) view.watchKeyword='';
      if (view.nav==='overview' && !view.watchKeyword) change('watch');
    } finally {
      writingWords=false;
      paintWords();
    }
  }
  const periodFor=area=>area==='apps'?view.appsPeriod:view.overviewPeriod;
  function originName(id) {
    return ({events:t('公开事件','Public events'),'event-partial':t('启用后事件','Events since activation'),github:t('GitHub 新增','GitHub additions'),snapshot:t('快照净增','Snapshot change'),
      partial:t('期内快照','Partial snapshot'),trending:'GitHub Trending'})[id] || t('暂无数据','Unavailable');
  }
  function breakdown(items,key) {
    const counts={events:0,'event-partial':0,github:0,snapshot:0,partial:0,trending:0};
    for (const row of items) if (row.origins?.[key]) counts[row.origins[key]]++;
    return Object.entries(counts).filter(([,n])=>n).map(([id,n])=>originName(id)+' '+n).join(' · ');
  }
  function sourceDescription(area) {
    const p=panels[area];
    if (!p?.ts) return '';
    if (p.source==='events') return p.warning==='events-lag'?t('采集延迟','Feed delayed'):p.eventStatus==='preparing'?t('采集中','Collecting'):
      t('公开事件 · ','Public events · ')+(p.eventMeta?.partial?t('启用后','Since activation'):label(periodFor(area)));
    if (p.provisional) return t('当前样本已重排，正在更新仓库列表','Local sample · Updating repositories');
    const metric=view[area+'Metric'], title=label(metric);
    if (p.basis==='all') return t('按累计 ','Total ')+title+t(' 排名',' ranking');
    if (p.checking) return t('正在核对 GitHub 新增记录…','Checking GitHub timestamps…');
    const sources=breakdown(p.items,metric);
    if (!sources) return settings.strictGrowth?t('暂无完整周期数据','No full-period data'):t('等待下一次采集计算增量','Waiting for another sample');
    return label(periodFor(area))+' '+title+' · '+sources;
  }
  function info(area,brief=false) {
    const p=panels[area];
    if (!p?.ts) return '';
    if (p.source==='events') {
      const unknown=Object.values(p.eventMeta?.unattributed||{}).reduce((n,x)=>n+(Number(x)||0),0);
      return 'OpenDigger · UTC+8'+(p.eventMeta?.collectedThrough?
        ' · '+t('采集至 ','Collected through ')+new Date(p.eventMeta.collectedThrough).toLocaleString(settings.uiLang):'')+
        (!brief && unknown?' · '+t(unknown+' 条记录待归属',unknown+' unattributed records'):'')+
        (p.eventMeta?.keyword && p.eventMeta.metadataPending?' · '+t('元数据补采 ','Metadata pending ')+p.eventMeta.metadataPending:'')+
        (!brief && p.eventMeta?.keyword?' · '+t('匹配名称、简介和 Topics','Matches names, descriptions and topics'):'');
    }
    const source=p.source==='mixed'?'GitHub Trending + Search':p.source==='trending'?'GitHub Trending':'GitHub Search';
    const fill=p.filling?t(' · 正在补充列表',' · Loading more repositories'):
      p.fillError?t(' · 补充查询未完成',' · Supplement unavailable'):'';
    if (brief) return source+fill;
    return sourceDescription(area)+' · '+source+fill+
      ' · '+new Date(p.ts).toLocaleString(settings.uiLang)+(p.checkWarning?' · '+errorText(p.checkWarning):'');
  }
  function methodology() {
    const title=t('排名说明','How rankings work');
    dialog('method',title,
      '<p>'+t('事件榜从 UTC+8 今日零点、周一零点或每月 1 日起统计新增 Star/Fork，从启用时起保留，不回填历史，不承诺全站完整。','Event boards start at UTC+8 midnight, Monday or day one, retaining actions since activation. Coverage is not globally complete.')+'</p>'+
      '<p>'+t('关键词匹配全部已采集仓库的名称、简介和 Topics，先筛选再按事件排名。元数据可能延迟。累计值独立更新，不影响事件排名。','Keywords match names, descriptions and topics across all collected repositories before event ranking. Metadata may lag. Totals update independently.')+'</p>'+
      '<p>'+t('应用、语言及分类筛选仍按已获取仓库的增量排名，可能漏掉候选外的高增长仓库。≈ 表示周期或元数据不完整，— 表示暂无数据。','Apps, language and category filters still rank fetched candidates. ≈ marks incomplete periods or metadata; — means unavailable.')+'</p>');
    modal.querySelector('footer').remove();
  }
  function periodBar(area) {
    const period=periodFor(area), now=Date.now(), all=period==='all';
    const start=GP.day(GP.periodStart(period,now));
    const end=GP.day(now);
    const date=all?t('全部时间','All time'):start===end?end:start+' – '+end.slice(start.slice(0,4)===end.slice(0,4)?5:0);
    const hint=all?t('按累计值排名','Ranked by totals'):area!=='apps' && requestFor('top').spec.events?t('公开事件榜 · UTC+8','Public events · UTC+8'):settings.strictGrowth?
      t('候选增量 · 完整周期','Candidate growth · Full periods'):
      t('候选增量','Candidate growth');
    return '<div class="period-bar">'+segmented(area,'Period',Object.keys(days),label,'period')+
      '<span class="date-range">'+date+'</span>'+
      button('method',(all?'':'<i class="verified-dot"></i>')+hint+icon('info',15),
        t('排名说明','How rankings work'),'method-link')+'</div>';
  }
  const brief=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:0});
  function countText(v) {
    const text=compact(v);
    return text.length>(v<0?5:4)?brief.format(v).replace('K','k'):text;
  }
  const signed=(v,exact=false)=>v==null?'—':(v>0?'+':'')+(exact?v.toLocaleString(settings.uiLang):countText(v));
  const marker=(row,key)=>({trending:'*',partial:'≈','event-partial':'≈'})[row.origins?.[key]] || '';
  function stats() {
    const top=panels.top;
    const items=top?.items || [];
    const period=view.overviewPeriod;
    const all=period==='all';
    const now=Date.now();
    const start=GP.periodStart(period,now);
    const saved=favorites.filter(r=>all || r.addedAt>=start).length;
    const ranked=items.filter(r=>all || r.delta!=null);
    const totalText=t('累计 ','Total ');
    const cards=metrics.map((key,i)=>{
      const valid=items.filter(r=>all || r.change?.[key]!=null);
      const values=valid.map(r=>all?r[key]:r.change[key]);
      const sum=values.reduce((n,x)=>n+x,0);
      const total=items.reduce((n,r)=>n+r[key],0);
      const mark=valid.some(r=>marker(r,key)==='*')?'*':valid.some(r=>marker(r,key))?'≈':'';
      const amount=!valid.length?'—':all?countText(total):mark+signed(sum);
      const sub=top?.source==='events' && items.some(r=>r[key]==null)?t('累计值补充中','Totals pending'):
        all?t('热门榜单','Top repos'):totalText+countText(total);
      return [i?'git-fork':'star',label(key)+(all?t(' 总数',' total'):t(' 增量',' change')),i?2:1,
        amount,sub,values,t('热门榜单 · 按排名显示数值分布','Top repos · Distribution by rank')+
        ' · '+valid.length+'/'+items.length+' · '+(valid.length?sum.toLocaleString():'—')+(all?'':' · '+breakdown(valid,key))];
    });
    const series=Array.from({length:14},(_,i)=>GP.shift(now,i-13)).filter(ms=>all || ms>=start)
      .map(ms=>favorites.filter(r=>r.addedAt<=ms && (all || r.addedAt>=start)).length);
    cards.push(['box',all?t('上榜仓库','Ranked repos'):t('可排名仓库','Ranked repos'),0,
      top?.ts?ranked.length:'—',t('样本 ','Sample ')+items.length,[],t('查看仓库列表','Browse repositories')],
      ['bookmark',all?t('我的收藏','Favorites'):t('新增收藏','New favorites'),3,
        all?saved:signed(saved),all?t('本地收藏','Local'):totalText+favorites.length,series,t('查看收藏','View favorites')]);
    return '<section class="summary">'+cards.map(([symbol,name,ci,value,sub,chart,title],i)=>
      button('card','<div class="caption"><span>'+icon(symbol,17)+'</span>'+name+
        '</div><div class="amount"><strong>'+value+'</strong><small>'+sub+'</small></div>'+
        (chart.length>1?spark(chart,colors[ci],true):''),title,'card surface card-'+ci,String(i))).join('')+'</section>';
  }
  function rank(n) {
    return '<span class="rank r'+(n<4?n:0)+(n>=100?' high-rank':'')+'">'+n+'</span>';
  }

  function growthValue(r,key,exact=false) {
    const n=r.change?.[key];
    const cls=n>0?'positive':n<0?'negative':'neutral';
    const mark=marker(r,key),source=r.origins?.[key];
    return '<b class="delta '+cls+'" data-source="'+(source||'missing')+'" title="'+originName(source)+' '+signed(n,true)+'">'+
      (mark==='≈'?mark:'')+signed(n,exact)+(mark==='*'?mark:'')+'</b>';
  }
  function countCell(r,key,showIcon=true,growth=false) {
    const n=r[key];
    const detail=(growth ? ' · '+originName(r.origins?.[key])+' '+signed(r.change?.[key],true) : '')+
      (r.metadataAt?' · '+new Date(r.metadataAt).toLocaleString(settings.uiLang):'');
    const amount=growth?growthValue(r,key)+(n!=null?'<small>'+countText(n)+'</small>':''):countText(n);
    return '<span class="count '+key+'" title="'+label(key)+' · '+t('累计 ','Total ')+(n?.toLocaleString()??'—')+detail+'">'+
      (showIcon?icon(key==='stars'?'star':'git-fork',14):'')+'<span>'+amount+'</span></span>';
  }
  function languageCell(r) {
    const palette={Python:'#3572a5',JavaScript:'#e6bb22',TypeScript:'#3178c6',Rust:'#d88752',
      Java:'#b07219',Go:'#00add8',Swift:'#f05138',Kotlin:'#9164d7','C++':'#f34b7d',C:'#555',Vue:'#41b883'};
    const color=Object.hasOwn(palette,r.language)?palette[r.language]:'#8090a7';
    return '<span class="language" title="'+esc(r.language)+'">'+(r.language?'<i style="background:'+color+'"></i><span>'+esc(r.language)+'</span>':'—')+'</span>';
  }
  function repoLink(r,showDetails=false) {
    const desc = r.description;
    return '<a class="repo" target="_blank" rel="noreferrer noopener" href="https://github.com/'+esc(r.fullName)+
      '" title="'+esc(r.fullName+(desc?'\n'+desc:''))+'">'+avatar(r.fullName)+'<span>'+esc(r.fullName)+
      (showDetails && desc?'<small>'+esc(desc)+'</small>':'')+'</span></a>';
  }

  function curve(r,area,maxValue) {
    const color=area==='watch' ? colors[2] : colors[1];
    const points=r.series || [];
    const metric=view[area+'Metric'];
    const title=(r.seriesKind==='event-hours'?t('小时新增趋势','Hourly additions'):t('查看仓库详情','View details'))+' · '+r.fullName+
      (r.delta==null?'':' · '+(r.delta>0?'+':'')+compact(r.delta)+' '+label(metric));
    let chart;
    if (points.length>1) chart=spark(points,color);
    else {
      const meter=Math.round(100*Math.log1p(r[metric]||0)/Math.log1p(maxValue));
      chart=periodFor(area)==='all'?'<i class="meter"><b style="width:'+meter+'%"></b></i>':icon('chart-no-axes-combined',15);
    }
    return button('detail',chart,title,'curve',r.fullName,attrs('area',area));
  }
  function saveButton(r) {
    const saved=favorites.some(f=>f.fullName===r.fullName);

    return button('favorite',icon('bookmark',16,saved),saved?t('编辑收藏','Edit favorite'):t('收藏仓库','Save repository'),
      'save'+(saved?' saved':''),r.fullName,' aria-pressed="'+saved+'"');
  }
  function pagination(count,area) {
    const mini=area!=='list';
    const size=mini?10:settings.overviewSize,pages=Math.ceil(count/size);
    const current=mini?boardPage[area]:listPage;
    if (mini && pages<=1) return '';
    const start=(current-1)*size+1,end=Math.min(current*size,count);
    const summary=t('共 '+count+' 条',count+' repositories');
    const pageButton=(n,body,title,cls,extra='')=>button(mini?'board-page':'page',body,title,'page '+cls,n,attrs('area',area)+extra);
    const position=pages>5?'<input class="page-number" inputmode="numeric" maxlength="3" value="'+current+
      '" data-area="'+area+'" data-pages="'+pages+'" aria-label="'+t('输入页码并按回车','Enter page number and press Enter')+'">':current;
    const controls=mini || pages>5?'<span class="position">'+position+' / '+pages+'</span>':
      Array.from({length:pages},(_,i)=>pageButton(i+1,i+1,t('第 '+(i+1)+' 页','Page '+(i+1)),'',i+1===current?' aria-current="page"':'')).join('');
    return '<nav class="pagination" aria-label="'+(mini?boardTitle(area):t('列表分页','Repository pages'))+'">'+
      '<span aria-live="polite">'+start+'–'+end+' / '+summary+'</span>'+
      (pages>1?pageButton(current-1,icon('chevron-right',16),t('上一页','Previous page'),'prev',current===1?' disabled':'')+controls+
      pageButton(current+1,icon('chevron-right',16),t('下一页','Next page'),'next',current===pages?' disabled':''):'')+'</nav>';
  }
  function rows(area) {
    const p=panels[area] || {};
    const mini=area==='top'||area==='watch';
    const ranked=area==='watch'?(p.items||[]).slice(0,settings.watchCount):p.items||[];
    const items=ranked.filter(r=>matches(r,query) && (mini || matches(r,local)));
    if (area==='watch' && !words.length) return empty(t('还没有关注关键词','No keywords yet'));
    if (!items.length) {
      if (p.loading || !panels[area]) return '<div class="skeleton" aria-label="'+t('加载中','Loading')+'"></div>';
      if (p.error || p.warning) return empty(p.warning==='partial'?t('本次搜索未返回结果，请重试','Search returned no rows. Retry'):errorText(p.error||p),'retry',t('重试','Retry'),area);
      if (p.source==='events' && p.eventStatus==='preparing') return empty(t('采集中','Collecting'));
      if (p.eventMeta?.keyword && p.eventMeta.metadataPending && !p.eventMeta.keywordRankingConfirmed) return empty(t('元数据补采中','Repository metadata is being collected'));
      if (query || (!mini && local)) return empty(t('没有匹配的仓库','No matching repositories'),'clear-text',t('清除筛选','Reset filters'),area);
      return empty(t('没有匹配的仓库','No matching repositories'),'reset',t('清除筛选','Reset filters'),area);
    }
    const warn=p.error || p.warning;
    const list=area==='list';
    if (list) listPage=Math.min(listPage,Math.ceil(items.length/settings.overviewSize));
    if (mini) boardPage[area]=Math.min(boardPage[area],Math.ceil(items.length/10));
    const offset=mini?(boardPage[area]-1)*10:list?(listPage-1)*settings.overviewSize:0;
    const visibleRows=mini?items.slice(offset,offset+10):list?items.slice(offset,offset+settings.overviewSize):items;
    const maxValue=(p.items||[]).reduce((max,r)=>Math.max(max,r[view[area+'Metric']]||0),1);
    const partial=warn && !p.error && !p.stale && p.warning==='partial';
    const warning=partial?
      '<details class="warning partial-note" data-area="'+area+'"'+(partialOpen.has(area)?' open':'')+'>'+
      '<summary>'+icon('info',13)+t('部分搜索结果','Partial search results')+icon('chevron-down',13)+'</summary>'+
      '<div><p>'+t('已获取 '+ranked.length+' 条。GitHub 未确认检索完整，Token 只提高请求配额。',
        ranked.length+' rows loaded. GitHub did not confirm full coverage. A token only increases the request quota.')+'</p>'+
      button('retry',t('重试','Retry'),t('重试','Retry'),'link',area)+'</div></details>':
      warn?'<div class="warning">'+icon('info',15)+esc(errorText(p.error || p))+(p.stale?t(' · 已显示缓存',' · Cached'):'')+
        button('retry',t('重试','Retry'),t('重试','Retry'),'link',area)+'</div>':'';
    return (partial?'':warning)+
      visibleRows.map((r,i)=>{
        const cat=view[area+'Category'] && view[area+'Category']!=='all' && !remote ? view[area+'Category'] : GP.categoryOf(r);
        const growth=periodFor(area)!=='all';
        const cells=countCell(r,'stars',mini,growth)+countCell(r,'forks',mini,growth);
        const chart=curve(r,area,maxValue);
        const detail=!mini;
        return '<div class="entry '+(mini?'mini':'wide')+(detail?' detailed':'')+'"'+attrs('name',r.fullName)+attrs('area',area)+'>'+
          rank(growth && r.delta==null?'—':offset+i+1)+repoLink(r,detail)+(mini ? chart+cells :
            '<span class="badge '+cat+'" title="'+esc(category(cat))+'">'+esc(category(cat))+'</span>'+languageCell(r)+cells+chart)+saveButton(r)+'</div>';
      }).join('')+(list||mini?pagination(items.length,area):p.more ? button('more',p.loading?t('加载中…','Loading…'):t('加载更多','Load more'),
        t('加载更多','Load more'),'more',area,p.loading?' disabled':''):'')+(partial?warning:'')+
      (p.eventMeta?.keyword && p.eventMeta.metadataPending?'<div class="catalog-state" title="'+esc(info(area))+'">'+
        (p.eventMeta.keywordRankingConfirmed?t('当前前 '+ranked.length+' 名不受待补元数据影响','Pending metadata cannot change these top '+ranked.length+' results'):
          t('待补元数据仍可能影响排名','Pending metadata may change this ranking'))+'</div>':'');
  }
  const boardTitle=area=>area==='watch'?titles().keywords:t('热门榜单','Top repositories');
  function miniPanel(area) {
    const watch=area==='watch';
    const title=boardTitle(area),p=panels[area];
    const desc=sourceDescription(area);
    const heading='<h2>'+icon(watch?'tag':'trophy',17)+title+'</h2>';
    return '<section class="surface board '+area+'"><div class="board-head">'+heading+
      '<div class="board-meta">'+(watch?chipRow():'<div class="basis" title="'+esc(desc)+'"><span>'+
        esc(p?.checking?t('正在核对','Checking…'):desc.replace(/^.*? · /,''))+'</span></div>')+'</div>'+
      segmented(area,'Metric',metrics,label,'metrics')+'</div>'+
      '<div class="entries" id="'+area+'-rows">'+rows(area)+'</div></section>';
  }
  function sortHeading(area,id) {
    const on=view[area+'Metric']===id;
    const suffix=t('增量','Δ');
    return button('choose',label(id)+(periodFor(area)==='all'?'':'<span class="suffix">'+suffix+'</span>')+icon(on?'arrow-down':'arrow-up-down',13),
      t('按 ','Sort by ')+label(id)+t(' 排名',''),'sort'+selected(on),id,
      attrs('field','Metric')+attrs('area',area)+' aria-pressed="'+on+'"');
  }
  function table(area) {
    const lang=view[area+'Language'];
    const filter=lang!=='all';
    const cats=area==='apps'?ids().slice(1):ids();
    const clear=t('清除','Clear');
    const remoteLabel=remote?button('reset',icon('search',15)+'<span>'+esc(remote)+'</span>'+icon('x',14),
      t('退出搜索','Exit search'),'remote',area):'';
    return '<section class="surface listing"><div class="toolbar">'+
      (remoteLabel||segmented(area,'Category',cats,category,'platforms'))+
      '<div class="table-controls">'+
      '<div class="tools">'+tool('filter-text','search',t('筛选当前列表','Filter this list'),'',filterOpen?'marked':'')+
      tool('filter','funnel',t('筛选分类和语言','Filter category and language'),area,filter?'marked':'')+
      (area==='apps'?button('manage-rules',icon('pencil',14)+'<span>'+t('管理分类','Categories')+'</span>',
        t('管理分类','Manage categories'),'manage-rules','',' aria-expanded="false"'):'')+'</div></div></div>'+
      (filter?'<div class="applied">'+button('clear-lang',esc(lang)+icon('x',14),clear+' '+lang,'chip selected',area)+'</div>':'')+
      '<div id="quick-filter" '+(!filterOpen?'hidden':'')+'>'+icon('search',17)+'<input id="local" type="search" placeholder="'+t('仓库名、语言或描述','Name, language or description')+'" value="'+esc(local)+'">'+tool('filter-text','x',t('关闭','Close'))+'</div>'+
      '<div class="wide headings"><span>#</span><span>'+t('仓库','Repository')+'</span><span>'+t('分类','Category')+
      '</span><span class="language">'+t('语言','Language')+'</span>'+metrics.map(id=>sortHeading(area,id)).join('')+
      '<span class="trend-title">'+t('趋势','Trend')+'</span><span>'+t('收藏','Save')+'</span></div>'+
      '<div class="entries" id="'+area+'-rows">'+rows(area)+'</div>'+
      '<div class="footnote" title="'+esc(info(area))+'"><span>'+esc(info(area,true))+'</span></div></section>';
  }
  function empty(text,action,name,value='') {
    return '<div class="empty">'+icon('inbox',31)+'<span>'+esc(text)+'</span>'+
      (action?button(action,name,name,'soft',value):'')+'</div>';
  }


  function manager() {
    const folder=view.favoriteCategory;
    const add=t('新建收藏夹','New folder');
    const heading='<div class="page-title"><h1>'+icon('bookmark',24)+titles().favorites+
      '<small>'+favorites.length+'</small></h1>'+button('new-folder',icon('plus',17)+add,add,'primary')+'</div>';
    const list=favorites.filter(r=>(folder==='all'||r.category===folder) && matches(r,query)).sort((a,b)=>b.addedAt-a.addedAt);
    const tabs=['all',...folders].map(f=>{
      const text=f==='all'?category('all'):folderName(f);
      return button('folder',esc(text)+'<small>'+(f==='all'?favorites.length:folderCount(f))+'</small>',text,'chip'+selected(folder===f),f);
    }).join('');
    return heading+'<section class="surface manager"><div class="manager-tabs">'+tabs+
      (folder!=='all'?tool('edit-folder','pencil',t('重命名收藏夹','Rename folder'),folder)+
        tool('delete-folder','trash',t('删除收藏夹','Delete folder'),folder):'')+'</div>'+
      (list.map(r=>'<div class="manage-row fav"'+attrs('name',r.fullName)+'>'+repoLink(r,true)+'<span class="badge">'+esc(folderName(r.category))+'</span>'+
        countCell(r,'stars')+countCell(r,'forks')+tool('detail','info',t('仓库详情','Details'),r.fullName,'fav-detail')+saveButton(r)+'</div>').join('')||
      empty(query?t('没有符合条件的收藏','No matching favorites'):t('暂无收藏','No favorites yet'),
        'nav',t('浏览榜单','Browse rankings'),'overview'))+'</section>';
  }
  function busyIndicator() {
    const areas=visible();
    const busy=areas.some(a=>panels[a]?.loading);
    const control=$('#bar [data-action=refresh]');
    control.classList.toggle('busy',busy);
    control.disabled=busy;
    const status=$('#status');
    const stamps=areas.map(a=>panels[a]?.ts).filter(Boolean);
    // Search completeness is independent of refresh success; keep that notice with its board.
    const needsAttention=areas.some(a=>{
      const p=panels[a];
      return p?.error || p?.stale || (p?.warning && p.warning!=='partial');
    });
    const time=stamps.length ? new Date(Math.max(...stamps)).toLocaleTimeString(settings.uiLang,
      {hour:'2-digit',minute:'2-digit',hour12:false}):'';
    status.className=busy?'updating':needsAttention?'outdated':'';
    status.textContent=busy?t('更新中…','Updating…'):!areas.length?t('本地数据','Local data'):
      needsAttention?t('部分数据未更新','Refresh incomplete'):time?t('更新于 ','Updated ')+time:'';
  }
  function content() {
    busyIndicator();
    const draft=view.nav==='apps' && $('#rule-editor');
    $('#content').classList.toggle('dual',periodFor(view.nav)!=='all');
    $('#content').style.setProperty('--limit',Math.min(10,Math.max(settings.topCount,settings.watchCount)));
    $('#content').innerHTML = view.nav==='overview' ? periodBar('overview')+stats()+'<div class="boards">'+miniPanel('top')+miniPanel('watch')+'</div>'+table('list') :
      view.nav==='apps' ? periodBar('apps')+table('apps') : manager();
    if (draft) mountRules(draft);
    revealWord();
    revealPlatform();
  }
  function revealPlatform() {
    const current=$('.platforms .selected');
    if (current) current.parentElement.scrollLeft=Math.max(0,current.offsetLeft-current.parentElement.clientWidth/2);
  }
  function revealWord() {
    const current = $('.chips .selected')?.closest('.word') || $('.chips .selected');
    if (current) current.parentElement.scrollLeft = Math.max(0,current.offsetLeft-current.parentElement.clientWidth/2);
  }
  function draw() { theme(); sidebar(); bar(); content(); }
  function requestFor(area,page=1) {
    const wide=area==='apps'||area==='list';
    const rule=wide && settings.rules.find(r=>r.id===view[area+'Category']);
    const keyword=area==='watch' ? view.watchKeyword || words[0] : wide ? remote || rule?.query || '' : '';
    const size=area==='watch'?Math.min(100,settings.watchCount):area==='apps'?settings.pageSize:
      area==='top' && settings.topCount>50?100:50;
    return GP.boardPlan({area,count:area==='watch'?settings.watchCount:settings.topCount,terms:area==='watch'?words:undefined,
      selected:area==='watch'?view.watchKeyword:undefined,category:keyword ? 'all':view[area+'Category'],keyword,metric:view[area+'Metric'],
      period:periodFor(area),language:view[area+'Language'],pageSize:size,page});
  }
  function current(area,p) { return panels[area]===p && visible().includes(area); }
  function project(result,spec) {
    return GP.project(result,{...spec,strictGrowth:settings.strictGrowth,refreshMinutes:settings.refreshMinutes},Date.now(),live,verified);
  }
  function remember(key,result) {
    if (result.stale || result.warning==='storage') return;
    hot.delete(key);
    hot.set(key,result);
    if (hot.size>GP.cacheLimits.groups) hot.delete(hot.keys().next().value);
  }
  function invalidate() {
    hot.clear();
    verified.clear();
    requests.clear();
    for (const panel of Object.values(panels)) panel.checking=false;
    epoch++;
  }
  function request(key,spec,force,items) {
    if (!items && !force && spec.events && GP.fresh(hot.get(key),settings)) return Promise.resolve(hot.get(key));
    if (!requests.has(key)) {
      const version=epoch;
      const promise=send(items?'additions':'query',{input:spec,force,items}).then(result=>{
        if (!items && version===epoch) remember(key,result);
        return result;
      }).finally(()=>{if (requests.get(key)===promise) requests.delete(key);});
      requests.set(key,promise);
    }
    return requests.get(key);
  }
  // Paint the full candidate list immediately. Only complete timestamp counts override the fallback.
  async function verify(area,p,spec,rows,force) {
    if (p.source==='events') return;
    if (spec.period==='all' || !rows?.length || p.stale || p.provisional || GP.day(p.ts)!==GP.day(Date.now())) return;
    const prefix=spec.period+':';
    const candidates=GP.candidates(rows,spec,settings);
    const items=(area==='watch'?candidates.slice(0,settings.watchCount):candidates)
      .map(({fullName,stars,forks,candidate})=>({fullName,stars,forks,candidate}));
    if (!items.length || (!force && items.every(r=>GP.fresh(verified.get(prefix+r.fullName),settings)))) return;
    const version=epoch,now=Date.now();
    const key='verify:'+prefix+JSON.stringify(items.map(r=>r.fullName));
    p.checking=true;
    let result;
    try {
      result=await request(key,spec,force,items);
      if (!Number.isFinite(result?.ts) || !Array.isArray(result.items)) throw {code:'format'};
    } catch (err) {
      result={items:[],ts:now,warning:err.code,until:err.until};
    }
    if (version!==epoch || !current(area,p)) return;
    p.checking=false;
    if (GP.day(now)!==GP.day(Date.now())) return;
    const byName=new Map(result.items.filter(r=>GP.validName(r?.fullName)).map(r=>[r.fullName,r.counts]));
    for (const {fullName} of items) {
      const id=prefix+fullName;
      if (!force && verified.get(id)?.ts>result.ts) continue;
      verified.delete(id);
      const counts=byName.get(fullName);
      verified.set(id,{ts:result.ts,stars:counts?.stars,forks:counts?.forks});
    }
    while (verified.size>GP.cacheLimits.verified*3) verified.delete(verified.keys().next().value);
    p.checkWarning=result.warning?{code:result.warning,until:result.until}:null;
    const names=new Set(items.map(r=>r.fullName));
    for (const id of visible()) {
      const panel=panels[id];
      if (id!==area && (panel?.loading || panel?.checking || periodFor(id)!==spec.period ||
          !panel?.items?.some(r=>names.has(r.fullName)))) continue;
      Object.assign(panel,project(panel,requestFor(id).spec));
      schedulePaint(id);
    }
  }
  // Fill only the requested board. Reuse the overview's Search page when Trending runs short.
  async function expandBoard(area,p,spec,first,force) {
    const limit=boardLimit(area);
    if (p.items.length>=limit || p.stale || p.provisional) return;
    const trend=first.source==='trending';
    if (!trend && !first.more) return;
    const size=trend?(limit>50?100:50):spec.pageSize;
    p.expanding=true;
    try {
      for (let page=trend?1:2;page*size<=1000 && p.items.length<limit;page++) {
        const batch=plan({...spec,period:'all',pageSize:size,page});
        const saved=hot.get(batch.key);
        const result=GP.fresh(saved,settings) && (!force || saved.ts>=p.started)?saved:
          await request(batch.key,batch.spec,force);
        if (!current(area,p)) return;
        if (result.stale || GP.day(result.ts)!==GP.day(p.ts)) {
          p.warning=result.warning || 'partial';
          p.until=result.until;
          break;
        }
        Object.assign(p,project(GP.overview(p,result,limit),spec));
        schedulePaint(area);
        if (!result.more || !result.items.length) break;
      }
    } catch (err) {
      p.warning=err.code || 'partial';
      p.until=err.until;
    } finally {
      p.expanding=false;
      if (current(area,p)) schedulePaint(area);
    }
  }
  // OR applies to text terms in repository search. Advanced queries retain their own
  // qualifier scope. Never construct parentheses, which repository search treats literally.
  async function loadKeywords(force,changing) {
    const {spec}=requestFor('watch');
    const limit=settings.watchCount;
    let batches=GP.watchQueries(words,spec);
    const key=JSON.stringify(batches.map(b=>b.key));
    const previous=panels.watch;
    const p=panels.watch={key,loading:true,items:[]};
    const active=()=>current('watch',p);
    const results=new Map();
    let failure;
    function paint() {
      const merged=GP.mergeWatch([...results.values()].filter(Boolean));
      if (merged) {
        Object.assign(p,project(merged,spec));
        if (failure) {p.warning=failure.code||'partial';p.until=failure.until;}
      } else if (failure) {
        p.error=failure;
        p.stale=!!p.items.length;
      }
      schedulePaint('watch');
    }
    if (previous?.key===key && previous.ts) Object.assign(p,project(previous,spec),
      {loading:true,error:null,checking:false,checkWarning:null});
    try {
      while (batches.length && active()) {
        const missing=[];
        for (const b of batches) {
          const saved=hot.get(b.key);
          if (GP.usable(saved)) results.set(b.key,saved);
          else {results.set(b.key,null);missing.push(b.key);}
        }
        if (missing.length) {
          const stored=await storage.get(missing);
          if (!active()) return;
          for (const id of missing) if (GP.usable(stored[id])) {
            remember(id,stored[id]);
            results.set(id,stored[id]);
          }
        }
        const pending=batches.filter(b=>force || !GP.fresh(results.get(b.key),settings));
        if (pending.length && [...results.values()].some(Boolean)) paint();
        if (pending.length && changing && !force) await new Promise(resolve=>setTimeout(resolve,80));
        const fetchNext=async()=>{
          while (pending.length && active() && failure?.code!=='rate') {
            const b=pending.shift();
            try {
              const result=await request(b.key,b.spec,force);
              results.set(b.key,result);
              if (result.warning==='rate') failure={code:'rate',until:result.until};
            } catch (err) {
              if (err.code==='query' && b.terms?.length>1) {
                results.delete(b.key);
                const split=b.terms.map(keyword=>({...plan({...b.spec,keyword}),terms:[keyword]}));
                batches=batches.flatMap(group=>group===b?split:[group]);
                for (const group of split) {
                  const saved=hot.get(group.key);
                  if (!force && GP.fresh(saved,settings)) results.set(group.key,saved);
                  else pending.push(group);
                }
              } else if (failure?.code!=='rate') failure=err;
            }
            if (active() && !p.items.length && results.get(b.key)) paint();
          }
        };
        if (pending.length) await Promise.all(Array.from({length:Math.min(3,pending.length)},fetchNext));
        if (!active()) return;
        paint();
        if (failure || p.warning || p.items.length>=limit) break;
        batches=batches.filter(b=>{
          const r=results.get(b.key);
          return r?.more && !r.stale && r.items.length && (b.spec.page+1)*spec.pageSize<=1000;
        }).map(b=>({...plan({...b.spec,page:b.spec.page+1}),terms:b.terms}));
      }
    } catch (err) { p.error=err; }
    finally {
      p.loading=false;
      if (active()) {
        if (!p.error) verify('watch',p,spec,p.items,force);
        schedulePaint('watch');
      }
    }
  }
  async function load(area,force=false,more=false,changing=false) {
    if (area==='watch' && !words.length) { panels.watch={items:[]};return; }
    if (area==='watch' && !view.watchKeyword && !requestFor('watch').spec.events) return loadKeywords(force,changing);
    const prior=panels[area];
    const page=more ? prior.page+1 : 1;
    const {key,spec,trending}=requestFor(area,page);
    const memory=GP.usable(hot.get(key))?hot.get(key):null;
    const reuse=more || prior?.key===key;
    const p=panels[area]={...(reuse ? prior : {}),key,loading:true,error:null,provisional:false,checking:false,checkWarning:null};
    p.started=Date.now();
    p.expanding=false;
    const mini=area==='top'||area==='watch';
    const fill=area==='list' && trending && plan({...spec,period:'all',pageSize:settings.topCount>50?100:50});
    let extra=fill && hot.get(fill.key),primary,pageRows;
    p.filling=!!fill && (force || !GP.fresh(extra,settings));
    p.fillError=false;
    function apply(result) {
      primary=result;
      if (area==='list') result=GP.overview(result,extra);
      if (mini) result=GP.overview(result,null,boardLimit(area));
      pageRows=result.items;
      const items=more ? [...new Map([...prior.items,...result.items].map(r=>[r.fullName,r])).values()] : result.items;
      Object.assign(p,project({...result,items},spec),{key,page,stale:!!result.stale,provisional:false});
    }
    function finish() {
      if (mini && primary) expandBoard(area,p,spec,primary,force);
      verify(area,p,spec,pageRows,force);
    }
    async function supplement() {
      if (changing && !force) await new Promise(resolve=>setTimeout(resolve,80));
      if (!current(area,p)) return;
      try {
        const result=await request(fill.key,fill.spec,force);
        if (!current(area,p)) return;
        p.fillError=!!result.stale;
        if (!result.stale) extra=result;
        if (primary?.source==='trending' && !p.loading) {
          apply(primary);
        }
      } catch {
        p.fillError=true;
      } finally {
        p.filling=false;
        if (current(area,p) && !p.loading) schedulePaint(area);
      }
    }
    if (p.filling) supplement();
    if (!more && memory) {
      apply(memory);
      if (!force && GP.fresh(memory,settings)) {
        p.loading=false;
        finish();
        return;
      }
    } else if (!more && reuse && prior?.ts) {
      apply(prior);
      Object.assign(p,{loading:true,error:null});
    } else if (changing && prior?.ts && spec.period!=='all' && GP.fresh(prior,settings) &&
      prior.items.some(r=>r.growth?.[spec.period]?.[spec.metric]!=null) &&
      ['daily','weekly','monthly'].some(period=>plan({...spec,period}).key===prior.key)) {
      // A new Trending window needs its own candidates. Re-rank today's observed set while waiting.
      apply({items:prior.items,ts:prior.ts,more:false,source:prior.source});
      p.provisional=true;
    }
    try {
      const saved=!more && !memory && (await storage.get(key))[key];
      if (!current(area,p)) return;
      if (GP.usable(saved)) {
        remember(key,saved);
        apply(saved);
        if (!force && GP.fresh(saved,settings)) return;
        schedulePaint(area);
      }
      if (changing && !force) {
        await new Promise(resolve=>setTimeout(resolve,80));
        if (!current(area,p)) return;
      }
      const result=await request(key,spec,force);
      if (current(area,p)) apply(result);
    } catch (err) {
      p.error=err;
      p.stale=!!p.items?.length;
      p.provisional=false;
    } finally {
      p.loading=false;
      if (current(area,p)) {
        if (!p.error) finish();
        schedulePaint(area);
      }
    }
  }
  const dirty=new Set();
  function schedulePaint(area) {
    const scheduled=dirty.size>0;
    dirty.add(area);
    if (scheduled) return;
    requestAnimationFrame(()=>{
      busyIndicator();
      for (const area of dirty) {
        if (!visible().includes(area)) continue;
        if (modal.open && activeModal?.type==='detail' && activeModal.area===area) {
          const row=panels[area]?.items?.find(r=>r.fullName===activeModal.repo.fullName);
          if (row) {
            activeModal.repo=row;
            modal.querySelector('.totals').innerHTML=detailCounts(row,area);
            modal.querySelector('.detail-source').textContent=info(area);
          }
        }
        if (area==='top' || area==='watch') {
          if (area==='top') {
            $('.summary').outerHTML=stats();
            $('.board.top').outerHTML=miniPanel(area);
          } else {
            // Leave the active input, scroll position and any in-progress click intact.
            $('#watch-rows').innerHTML=rows('watch');
          }
        } else {
          $('#'+area+'-rows').innerHTML=rows(area);
          $('.footnote').title=info(area);
          $('.footnote span').textContent=info(area,true);
        }
      }
      dirty.clear();
      const progress=$('#metadata-progress');
      if(progress)progress.innerHTML=metadataBody();
    });
  }
  function refresh(areas=visible(),force=false,changing=false) {
    for (const area of areas) load(area,force,false,changing);
    if ($('#bar [data-action=refresh]')) busyIndicator();
  }
  function change(area) {
    for (const id of ['watch','top']) if (area==='overview' || area===id) boardPage[id]=1;
    if (area==='overview' || area==='list') listPage=1;
    persistView();
    refresh(area==='overview'?visible():[area],false,true);
    if (area==='top' || area==='watch') {
      schedulePaint(area);
    } else if (area==='list') {
      $('.listing').outerHTML=table(area);
      revealPlatform();
    } else {
      content();
      $('.period .selected')?.focus({preventScroll:true});
    }
  }
  function navigate(nav) {
    editingWords=false;
    if (nav==='overview') view.watchKeyword='';
    wordDraft=null;
    listPage=1;
    boardPage.top=boardPage.watch=1;
    view.nav=nav;
    query=local=remote='';
    filterOpen=false;
    toggleNavigation(false);
    persistView();
    refresh();
    draw();
    $('main').scrollTop=0;
    window.scrollTo(0,0);
  }
  function option(value,text,chosen) {
    return '<option value="'+esc(value)+'"'+(value===chosen?' selected':'')+'>'+esc(text)+'</option>';
  }
  function select(name,title,values,chosen,describe=String) {
    const options=values.map(v=>[String(v),describe(v)]);
    return '<div class="picker '+name+'"'+attrs('name',name)+attrs('title',title)+
      attrs('options',JSON.stringify(options))+attrs('initial',String(chosen))+'></div>';
  }
  const schedules=[['autoRefresh','refreshMinutes'],['backgroundEnabled','snapshotMinutes']];
  function scheduleField(s,index,title) {
    const [enabled,name]=schedules[index];
    const minutes=s[name];
    const unit=s[name+'Unit'] || (minutes%60===0?60:1);
    const unitLabel=v=>v===1?t('分钟','min'):v===60?t('小时','hours'):t('天','days');
    return '<section class="schedule">'+toggle(enabled,title,s[enabled])+
      '<div class="duration"><input type="text" inputmode="decimal" maxlength="10" autocomplete="off" '+
      'name="'+name+'" value="'+minutes/unit+'" data-minutes="'+minutes+'" aria-label="'+title+'" title="'+t('1 分钟至 7 天','1 minute to 7 days')+'">'+
      select(name+'Unit',title+t('单位',' unit'),GP.units,unit,unitLabel)+'</div></section>';
  }
  function enableSchedule([enabled,name]) {
    const disabled=!modal.querySelector('[name='+enabled+']').checked;
    modal.querySelector('[name='+name+']').disabled=disabled;
    GPPicker.disable($('.'+name+'Unit'),disabled);
  }
  const langLabel = v=>v==='all'?t('全部语言','All languages'):v;
  function choices(name,title,options,chosen,describe=String) {
    return '<div class="pref-card"><fieldset class="choice '+name+'"><legend>'+title+'</legend><div>'+
      options.map((value,i)=>'<label><input type="radio" name="'+name+'" value="'+value+'"'+
        (value===chosen?' checked':'')+'><span>'+(name==='theme'?'<i class="swatch '+value+'"></i>':'')+
        esc(describe(value,i))+'</span></label>').join('')+'</div></fieldset></div>';
  }
  function toggle(name,title,on) {
    return '<label class="toggle"><span>'+title+'</span>'+
      '<input type="checkbox" role="switch" name="'+name+'"'+(on?' checked':'')+'></label>';
  }
  const sizes={topCount:1000,watchCount:1000,overviewSize:50,pageSize:100};
  function sizeField(name,title,s) {
    return '<label>'+title+'<input name="'+name+'" inputmode="numeric" type="number" min="1" max="'+sizes[name]+
      '" step="1" required title="1–'+sizes[name]+'" value="'+s[name]+'"></label>';
  }
  function ruleRow({id='rule-'+crypto.randomUUID(),name='',query=''}={}) {
    return '<div class="rule-row" data-id="'+id+'"><input class="rule-name" maxlength="24" autocomplete="off" '+
      'aria-label="'+t('分类名称','Category name')+'" placeholder="'+t('分类名称','Name')+'" value="'+esc(name)+'">'+
      '<input class="rule-query" maxlength="80" autocomplete="off" spellcheck="false" aria-label="'+t('搜索规则','Search rule')+
      '" placeholder="topic:llm language:Python" value="'+esc(query)+'">'+tool('delete-rule','trash',t('移除分类','Remove category'))+'</div>';
  }
  function mountRules(form) {
    $('.manage-rules').setAttribute('aria-expanded','true');
    $('.toolbar').after(form);
  }
  function editRules(open) {
    const trigger=$('.manage-rules');
    trigger.setAttribute('aria-expanded',String(open));
    $('#rule-editor')?.remove();
    if (!open) { trigger.focus();return; }
    const form=document.createElement('form');
    form.id='rule-editor';
    form.innerHTML='<div class="rule-rows">'+(settings.rules.length?settings.rules.map(ruleRow).join(''):ruleRow())+'</div>'+
      '<div class="rule-foot">'+button('add-rule',icon('plus',15)+t('新增分类','Add category'),t('新增分类','Add category'),'link')+
      '<span role="alert"></span>'+button('cancel-rules',t('取消','Cancel'),t('取消','Cancel'),'soft')+
      '<button type="submit" class="primary">'+t('保存','Save')+'</button></div>';
    mountRules(form);
    $('.rule-name').focus();
  }
  async function saveRules(form) {
    const rules=[];
    for (const row of form.querySelectorAll('.rule-row')) {
      const name=clean(row.querySelector('.rule-name').value),query=clean(row.querySelector('.rule-query').value);
      if (!name && !query) continue;
      rules.push({id:row.dataset.id,name,query});
      if (GP.appRules(rules).length!==rules.length) {
        row.querySelector(!query || /\bis:(private|internal)\b/i.test(query)?'.rule-query':'.rule-name').focus();
        form.querySelector('[role=alert]').textContent=t('填写不重复的名称和公开仓库条件','Enter a unique name and public query');
        return;
      }
    }
    await saveSettings({...settings,rules},view.density,true);
  }
  function metadataBody() {
    const entries=[panels.top,panels.watch,...hot.values()].filter(p=>p?.eventMeta);
    const meta=entries.sort((a,b)=>(Date.parse(b.eventMeta.generatedAt)||b.ts)-(Date.parse(a.eventMeta.generatedAt)||a.ts))[0]?.eventMeta;
    if(!meta?.repositories)return '<strong>'+t('事件元数据','Event metadata')+'</strong><small>'+t('随榜单加载','Loads with event rankings')+'</small>';
    const total=meta.repositories,done=meta.metadataRepositories||0,progress=meta.metadataProgress||{};
    const pending=meta.metadataUnindexed??meta.metadataPending;
    const eta=progress.status==='complete'?(meta.metadataUnavailable?t('可访问部分已补齐','Accessible repos indexed'):t('已补齐','Indexed')):Number.isFinite(progress.etaHours)?
      t('预计约 '+Math.max(1,Math.ceil(progress.etaHours))+' 小时','About '+Math.max(1,Math.ceil(progress.etaHours))+' hours'):
      progress.status==='growing'?t('队列仍在增长','Queue growing'):t('补采中','Indexing');
    const hint=t('按最近吞吐与新增速度估算，调度和限流可能影响时间。不可访问：','Estimated from recent throughput and arrivals; scheduling and rate limits can change it. Unavailable: ')+(meta.metadataUnavailable||0);
    return '<div class="metadata-heading"><strong>'+t('事件元数据','Event metadata')+'</strong><span>'+done.toLocaleString()+' / '+total.toLocaleString()+'</span></div>'+
      '<progress value="'+done+'" max="'+total+'" aria-label="'+t('元数据补齐进度','Metadata indexing progress')+'"></progress>'+
      '<div class="metadata-caption" title="'+esc(hint)+'"><small>'+t('待补 ','Pending ')+(pending||0).toLocaleString()+'</small><small>'+eta+'</small></div>';
  }
  function settingsBody(s=settings,density=view.density) {
    const tabs=[t('外观','Display'),t('榜单','Rankings'),t('数据','Data'),t('关于','About')];
    const titles=[t('跟随系统','System'),t('浅色','Light'),t('深色','Dark')];
    const spacing=[t('紧凑','Compact'),t('标准','Standard'),t('宽松','Roomy')];
    const panel=i=>'<section class="pref-pane" role="tabpanel" aria-labelledby="pref-tab-'+i+
      '" id="pref-'+i+'"'+(i?' hidden':'')+'>';
    return '<div class="pref-tabs" role="tablist">'+tabs.map((name,i)=>
      button('pref-tab',icon(['sun','trophy','refresh-cw','info'][i],16)+name,name,'',i,
        ' id="pref-tab-'+i+'" role="tab" aria-controls="pref-'+i+'" aria-selected="'+(!i)+'" tabindex="'+(i?-1:0)+'"')).join('')+
      '</div><div class="pref-body">'+panel(0)+
      choices('theme',t('主题','Theme'),['auto','light','dark'],s.theme,(_,i)=>titles[i])+
      choices('uiLang',t('界面语言','Interface language'),['zh-CN','en'],s.uiLang,v=>v==='en'?'English':'简体中文')+
      choices('density',t('列表行距','Row spacing'),['compact','standard','roomy'],density,(_,i)=>spacing[i])+
      '</section>'+panel(1)+
      choices('defaultPeriod',t('默认周期','Default period'),Object.keys(days),s.defaultPeriod,label)+
      choices('defaultMetric',t('默认排序指标','Default ranking'),metrics,s.defaultMetric,label)+
      '<div class="pref-card size-card"><div class="form-grid">'+sizeField('topCount',t('热门榜单抓取量','Top results'),s)+
      sizeField('watchCount',t('关键词抓取量','Keyword results'),s)+
      sizeField('overviewSize',t('总览每页数量','Overview per page'),s)+
      sizeField('pageSize',t('应用每页数量','Apps per page'),s)+'</div></div>'+
      '<div class="pref-card">'+toggle('strictGrowth',t('仅完整周期','Full periods only'),s.strictGrowth)+'</div></section>'+
      panel(2)+
      '<div class="pref-card schedules-card">'+scheduleField(s,0,t('前台刷新','Dashboard refresh'))+
      scheduleField(s,1,t('后台采集','Snapshots'))+'</div>'+
      '<div class="pref-card token-field"><div class="token-heading"><label for="github-token">GitHub Token</label>'+
      button('token-help',icon('info',14)+t('获取方法','How to get one'),t('获取 Token','Get a token'),'link','',' aria-expanded="false" aria-controls="token-help"')+
      '</div><input id="github-token" type="password" name="githubToken" maxlength="255" autocomplete="off" spellcheck="false" placeholder="'+
      (s.githubToken?t('已保存，留空保留','Saved, leave blank to keep'):t('可选，仅存本机','Optional, stored locally'))+'">'+
      '<div id="token-help" hidden><ol><li>'+t('打开 ','Open ')+
      '<a href="https://github.com/settings/personal-access-tokens/new?name=GitPulse&expires_in=30" target="_blank" rel="noopener noreferrer">'+
      t('GitHub 创建页面','the GitHub token page')+'</a>'+t('，选择 Fine-grained token。',' and choose a fine-grained token.')+'</li>'+
      '<li>'+t('名称填 GitPulse，选择有效期，Resource owner 选自己。','Name it GitPulse, set an expiry and choose yourself as Resource owner.')+'</li>'+
      '<li>'+t('Repository access 选 Public repositories。不增加私有仓库或写入权限。',
        'Choose Public repositories under Repository access. No private or write permissions are needed.')+'</li>'+
      '<li>'+t('点 Generate token，复制到此处并保存。','Generate the token, paste it here and save.')+'</li></ol>'+
      '<p>'+t('Token 仅存本机、仅发给 GitHub API。不要分享。它提高配额，不保证搜索完整。',
        'Stored locally and sent only to GitHub API. Keep it private. It increases quota, not search completeness.')+'</p>'+
      '<a href="https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens" target="_blank" rel="noopener noreferrer">'+
      t('官方说明','Official guide')+'</a></div></div>'+
      (s.githubToken?'<label class="check"><input type="checkbox" name="forget">'+t('移除已保存的 Token','Remove saved token')+'</label>':'')+
      '<div class="pref-card metadata-card" id="metadata-progress" aria-live="polite">'+metadataBody()+'</div>'+
      '<div class="maintenance">'+button('snapshot',icon('refresh-cw',14)+t('立即采集','Snapshot'),t('立即采集','Snapshot'),'soft')+
      button('clear',t('清除查询缓存','Clear cache'),t('保留快照、收藏和关键词','Keep history and library'),'soft')+'</div>'+
      '</section>'+panel(3)+
      '<div class="about-brand">'+icon('github',36)+'<div><strong>GitPulse</strong><p>'+t('轻量 GitHub 看板与本地工具','A lightweight GitHub dashboard and local tools')+'</p></div></div>'+
      '<div class="about-links">'+[
        ['https://github.com/librajz/gitpulse-extension','GitHub',t('源代码','Source code')],
        ['https://github.com/librajz/gitpulse-extension/releases/tag/v1.0.0',t('当前发布','Current release'),t('下载安装包','Download')],
        ['https://github.com/librajz/gitpulse-extension/issues',t('问题反馈','Issues'),t('反馈与建议','Feedback')],
        ['https://github.com/librajz/gitpulse-extension/blob/main/docs/PRIVACY.md',t('隐私说明','Privacy'),t('数据与权限','Data and permissions')]
      ].map(([url,title,description])=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer"><strong>'+title+'</strong><small>'+description+' ↗</small></a>').join('')+'</div>'+
      '<div class="release-info" id="release-info" aria-live="polite">'+releaseBody()+'</div>'+
      '<small>'+t('同版本更新：覆盖原目录后重新加载扩展。','Same-version update: replace the original files, then reload the extension.')+'</small></section></div>';
  }
  function openSettings(reset=false) {
    const defaults=t('恢复默认','Reset');
    const body=reset?settingsBody({...GP.defaults,githubToken:settings.githubToken},'standard'):settingsBody();
    dialog('settings',t('设置','Settings'),body,'',t('保存','Save'),button('defaults',defaults,defaults,'link reset'));
    $('#editor').noValidate=true;
    schedules.forEach(enableSchedule);
    checkRelease(false);
    if (reset) notice(t('已恢复默认选项，保存后生效','Defaults selected. Save to apply.'));
  }
  function releaseBody() {
    const current=chrome.runtime.getManifest?.().version || '—';
    const info=releaseInfo;
    const status=info?.status==='error'?t('检查失败','Check failed'):
      info?.status==='rate'?t('稍后重试','Try later'):
      info?.available?t('新版本 ','New version ')+info.latest:
      info?.status==='unpublished'?t('尚无正式版本','No release yet'):
      info?.status==='ok'?t('当前发布 ','Current release ')+info.latest:'';
    const link=info?.available?'<a class="link" href="'+esc(info.url)+'" target="_blank" rel="noopener noreferrer">'+
      t('查看更新','View release')+'</a>':'';
    return '<div><strong>GitPulse '+esc(current)+'</strong><small>'+esc(status)+'</small></div>'+
      '<div>'+link+button('check-release',t('检查更新','Check for updates'),t('检查更新','Check for updates'),'soft')+'</div>';
  }
  async function checkRelease(force) {
    const button=$('[data-action=check-release]');
    if (button) button.disabled=true;
    try {
      const info=await send('release',{force});
      if (['ok','unpublished','rate','error'].includes(info?.status)) releaseInfo=info;
    } catch {releaseInfo={...releaseInfo,status:'error'};}
    const control=$('#bar [data-action=settings]');
    if (control) {
      control.classList.toggle('has-update',!!releaseInfo?.available);
      control.title=settingsTitle();
      control.setAttribute('aria-label',settingsTitle());
    }
    const box=$('#release-info');
    if (box) box.innerHTML=releaseBody();
  }
  function selectTab(id) {
    for (const tab of modal.querySelectorAll('[role=tab]')) {
      const selected=tab.dataset.value===id;
      tab.setAttribute('aria-selected',String(selected));
      tab.tabIndex=selected?0:-1;
      $('#'+tab.getAttribute('aria-controls')).hidden=!selected;
      if (selected) tab.focus();
    }
    $('.pref-body').scrollTop=0;
  }
  modal.addEventListener('close',()=>{ if (!modal.open) globalThis.GPPicker?.clear(); });
  function dialog(type,title,body,value='',submit=t('保存','Save'),side='') {
    globalThis.GPPicker?.clear();
    activeModal={type,value};
    modal.className=type;
    const cancel=t('取消','Cancel');
    modal.innerHTML='<form id="editor"><div class="modal-title"><h2 id="modal-title">'+esc(title)+'</h2>'+
      tool('close','x',t('关闭','Close'))+'</div>'+body+
      '<div id="validation" role="alert"></div><footer>'+side+button('close',cancel,cancel,'soft')+
      '<button type="submit" class="primary'+(type.startsWith('delete-')?' destructive':'')+'">'+submit+'</button></footer></form>';
    if (!modal.open) modal.showModal();
    globalThis.GPPicker?.mount(modal);
    modal.querySelector('[autofocus]')?.select();
  }
  function folderEditor(value='') {
    const title=value?t('重命名收藏夹','Rename folder'):t('新建收藏夹','New folder');
    dialog('folder',title,'<label>'+t('收藏夹名称','Folder name')+
      '<input name="name" required autofocus maxlength="40" value="'+esc(value)+'" placeholder="'+
      t('例如，工作','e.g. Work')+'"></label>',value);
  }
  function getRepo(name) {
    return visible().map(a=>panels[a]?.items?.find(r=>r.fullName===name)).find(Boolean) ||
      favorites.find(r=>r.fullName===name);
  }
  function detailCounts(repo,area) {
    return metrics.map(key=>'<div><span>'+icon(key==='stars'?'star':'git-fork',15)+label(key)+'</span>'+
      (area && periodFor(area)!=='all'?'<span>'+originName(repo.origins?.[key])+' '+growthValue(repo,key,true)+'</span>':'')+
      '<span>'+t('累计','Total')+' <b>'+(repo[key]?.toLocaleString()??'—')+'</b></span></div>').join('');
  }
  function detailDrawer(name,area) {
    const repo=panels[area]?.items?.find(r=>r.fullName===name)||getRepo(name);
    if (!repo) return;
    const saved=favorites.find(f=>f.fullName===name);
    const edit=saved?t('编辑收藏','Edit favorite'):t('收藏仓库','Save repository');
    const metric=label(view[area+'Metric'] || 'stars');
    const series=area ? (repo.series||[]).filter(Number.isFinite) : [];
    const tags=(repo.topics || []).map(w=>'<span class="badge">'+esc(w)+'</span>').join('');
    const chart=series.length>1 ? '<div class="plot">'+spark(series,colors[1],true)+
      '<input id="sample" type="range" min="0" max="'+(series.length-1)+'" value="'+(series.length-1)+
      '" title="'+t('拖动或使用方向键查看每次记录','Drag or use arrow keys to inspect observations')+
      '" aria-label="'+metric+t(' 记录',' observation')+'"></div><output class="range" for="sample"></output>':
      '<p>'+t('历史数据不足，积累快照后显示趋势。','More snapshots are needed to show a trend.')+'</p>';
    const close=t('关闭','Close');
    const open=t('在 GitHub 打开','Open on GitHub');
    activeModal={type:'detail',repo,area,series,metric,plot:Graphic.plotData(series,true)};
    modal.className='drawer-panel details';
    modal.innerHTML='<article><div class="modal-title"><h2 id="modal-title">'+t('仓库详情','Repository details')+
      '</h2>'+tool('close','x',close)+'</div><div class="repo-heading">'+avatar(name)+'<strong>'+esc(name)+'</strong>'+
      tool('copy','copy',t('复制链接','Copy link'),name)+'</div>'+
      (repo.description ? '<p>'+esc(repo.description)+'</p>':'')+
      '<div class="tags">'+languageCell(repo)+tags+'</div><div class="totals">'+
      detailCounts(repo,area)+'</div>'+
      (area?(panels[area]?.source==='events'?'':'<h3>'+metric+t(' 趋势',' history')+'</h3><div class="history">'+chart+'</div>')+'<p class="detail-source">'+esc(info(area))+'</p>':'')+
      (saved?'<div class="saved-location">'+icon('folder',16)+esc(folderName(saved.category))+'</div>':'')+
      '<div id="validation" role="status"></div><footer>'+button('favorite',icon('bookmark',16,!!saved)+edit,edit,'soft',name)+
      '<a class="primary" href="https://github.com/'+esc(name)+'" target="_blank" rel="noreferrer noopener">'+open+icon('external-link',15)+'</a></footer></article>';
    modal.showModal();
    if (series.length>1) updateSample();
  }
  function updateSample() {
    const sample=$('#sample');
    const {series,metric,plot}=activeModal;
    const index=Number(sample.value);
    const value=Math.round(series[index]).toLocaleString(settings.uiLang);
    const position=t('第 '+(index+1)+' / '+series.length+' 次记录','Observation '+(index+1)+' / '+series.length);
    sample.setAttribute('aria-valuetext',position+' · '+value+' '+metric);
    const [x,y]=plot.coords[index];
    $('.plot').style.setProperty('--point',100*x/plot.width+'%');
    $('.plot circle').setAttribute('cx',x);
    $('.plot circle').setAttribute('cy',y);
    $('.range').innerHTML='<span>'+esc(position)+'</span><b>'+value+' '+metric+'</b>';
  }
  function favoriteDialog(name) {
    const source=modal.open && activeModal?.type==='detail'?activeModal.repo:getRepo(name);
    const current=favorites.find(r=>r.fullName===name);
    const folder=current?.category || (view.favoriteCategory!=='all'?view.favoriteCategory:'');
    const remove=t('移除收藏','Remove');
    dialog('favorite',current?t('编辑收藏','Edit favorite'):t('收藏仓库','Save repository'),
      '<p class="chosen-repo">'+avatar(name)+esc(name)+'</p><label>'+t('选择收藏夹或输入新名称','Select or create a folder')+
      '<input list="folderList" name="name" maxlength="40" autofocus value="'+esc(folder)+'" placeholder="'+t('未分类','Unsorted')+'"></label>'+
      '<datalist id="folderList">'+folders.map(f=>option(f,folderName(f))).join('')+'</datalist><div class="manager-tabs">'+
      folders.map(f=>button('use-folder',esc(folderName(f)),folderName(f),'chip'+selected(folder===f),f)).join('')+'</div>',name,
      t('保存收藏','Save'),current?button('remove',remove,remove,'danger',name):'');
    activeModal.repo=source;
  }
  async function updateLibrary(changes) {
    const values={};
    for (const [field,value] of Object.entries(changes)) values[keys[field]]=value;
    await storage.set(values);
    if (changes.folders) folders=changes.folders;
    if (changes.favorites) favorites=changes.favorites;
    if (!words.includes(view.watchKeyword)) view.watchKeyword='';
    if (!folders.includes(view.favoriteCategory)) view.favoriteCategory='all';
    await persistView();
    sidebar();
    content();
  }
  async function saveSettings(next,density=view.density,fromApps=false) {
    const changed=Object.keys(next).filter(k=>k==='rules'?JSON.stringify(settings.rules)!==JSON.stringify(next.rules):settings[k]!==next[k]);
    await send('settings',{settings:next});
    if (fromApps) $('#rule-editor')?.remove();
    settings=next;
    if (changed.some(k=>k==='overviewSize'||k.startsWith('default'))) listPage=1;
    view.density=density;
    if (changed.includes('githubToken')) invalidate();
    if (changed.includes('defaultPeriod')) view.overviewPeriod=view.appsPeriod=next.defaultPeriod;
    if (changed.includes('defaultMetric')) for (const area of Object.keys(actions)) view[area+'Metric']=next.defaultMetric;
    if (!ids().slice(1).includes(view.appsCategory)) view.appsCategory='android';
    if (!ids().includes(view.listCategory)) view.listCategory='all';
    if (changed.includes('rules')) listPage=1;
    if (changed.includes('strictGrowth')) {
      for (const id of visible()) {
        if (panels[id]?.ts) Object.assign(panels[id],project(panels[id],requestFor(id).spec));
      }
    }
    await persistView();
    scheduleRefresh();
    for (const id of ['top','watch']) if (changed.includes(id+'Count')) boardPage[id]=1;
    if (changed.some(k=>k.startsWith('default')||['githubToken','pageSize','refreshMinutes','topCount','watchCount','rules'].includes(k))) refresh();
    draw();
    if (modal.open) modal.close();
    if (!fromApps) notice(t('设置已保存','Settings saved'));
  }
  async function submit(form) {
    const {type,value,repo}=activeModal;
    const data=Object.fromEntries(new FormData(form));
    const name=clean(data.name,40);
    const invalid=message=>$('#validation').textContent=message;
    if (type==='settings') {
      for (const [key,max] of Object.entries(sizes)) if (!GP.boardCount(data[key],max)) {
        selectTab('1');
        form.elements.namedItem(key).focus();
        return invalid(t('请输入 1–'+max+' 的整数','Enter an integer from 1 to '+max));
      }
      for (const [enabled,key] of schedules) {
        const field=form.elements.namedItem(key);
        const minutes=GP.interval(field.value,data[key+'Unit']);
        if (data[enabled] && minutes==null) {
          selectTab('2');
          field.setAttribute('aria-invalid','true');
          field.focus();
          return invalid(t('请输入 1 分钟至 7 天之间的间隔，精确到整分钟。','Use a whole number of minutes between 1 minute and 7 days.'));
        }
        data[key]=minutes ?? Number(field.dataset.minutes);
      }
      const githubToken=data.forget?'':(data.githubToken.trim()||settings.githubToken);
      const next={...data,rules:settings.rules,githubToken,rankingSize:settings.rankingSize,
        autoRefresh:!!data.autoRefresh,backgroundEnabled:!!data.backgroundEnabled,strictGrowth:!!data.strictGrowth};
      await saveSettings(GP.state({[keys.settings]:next}).settings,data.density);

    } else if (type==='folder'||type==='favorite') {
      if (name.toLowerCase()==='all' || (type==='folder' && !name)) return invalid(t('请更换收藏夹名称','Choose another folder name'));
      const match=folders.find(f=>f.toLowerCase()===name.toLowerCase());
      if (type==='folder') {
        if (match && match!==value) return invalid(t('收藏夹已存在','Folder already exists'));
        const renamed=folders.map(f=>f===value?name:f);
        const moved=favorites.map(r=>r.category===value?{...r,category:name}:r);
        await updateLibrary({folders:value?renamed:[...folders,name],favorites:moved});
        if (view.nav==='favorites') { view.favoriteCategory=name; await persistView(); }
      } else {
        const folder=match||name||'未分类';
        const old=favorites.find(r=>r.fullName===value);
        const entry={fullName:value,stars:repo.stars,forks:repo.forks,language:repo.language,topics:repo.topics,
          description:repo.description,category:folder,addedAt:old?.addedAt||Date.now()};
        await updateLibrary({folders:folders.includes(folder)||folder==='未分类'?folders:[...folders,folder],
          favorites:[...favorites.filter(r=>r.fullName!==value),entry]});
        modal.close();
        notice(t('已收藏到「'+folder+'」','Saved to '+folder));
      }

    } else if (type==='delete-folder') {
      const moved=favorites.map(r=>r.category===value?{...r,category:'未分类'}:r);
      const names=folders.filter(f=>f!==value);
      await updateLibrary({folders:names,favorites:moved});
    } else if (type==='filter') {
      view[value+'Language']=data.lang;
      if (data.category) view[value+'Category']=data.category;
      change(value);
    }
    if (modal.open) modal.close();
    sidebar();
    content();
  }

  let actionId=0;
  async function act(el) {
    const {action,value,area,field}=el.dataset;
    const current=++actionId;
    if ((action==='settings'||action==='filter') && !globalThis.GPPicker) {
      try {await GPToolbox.controls();}
      catch {return notice(t('组件加载失败，请重试','Failed to load. Retry.'));}
      if (current!==actionId) return;
    }
    switch (action) {
      case 'drawer':
        if (narrow.matches) toggleNavigation(!document.body.classList.contains('show-nav'));
        else {view.collapsed=!view.collapsed;theme();toggleNavigation(false);persistView();}
        break;
      case 'dismiss-nav':toggleNavigation(false);$('#mobile-nav .drawer').focus();break;
      case 'utility':
        if (narrow.matches) toggleNavigation(false);
        globalThis.GPPicker?.clear();
        activeModal={type:'toolbox'};
        GPToolbox.open(modal,value,t);
        break;

      case 'board-page': {
        boardPage[area]=Math.max(1,Number(value));
        $('#'+area+'-rows').innerHTML=rows(area);
        $('#'+area+'-rows .pagination button:enabled')?.focus({preventScroll:true});
        break;
      }
      case 'nav':
        if (value==='favorites') view.favoriteCategory='all';
        navigate(value);break;
      case 'expand':openFavorites=!openFavorites;sidebar();break;
      case 'folder':view.favoriteCategory=value;navigate('favorites');break;
      case 'word':
        if (view.watchKeyword!==value) {
          view.watchKeyword=value;
          paintWords();
          change('watch');
        }
        break;
      case 'new-word':editingWords=false;wordDraft='';paintWords();break;
      case 'edit-word':editingWords=!editingWords;paintWords();break;
      case 'delete-word':await updateWords(value);break;
      case 'refresh':
        if (!visible().length) { await reloadLibrary();notice(t('本地数据已更新','Local data reloaded')); }
        else if (!visible().some(a=>panels[a]?.loading)) refresh(visible(),true);
        break;
      case 'retry': refresh([value],panels[value]?.warning!=='rate');break;
      case 'more':load(value,false,true);content();break;
      case 'page':
        listPage=Math.max(1,Number(value));
        $('#list-rows').innerHTML=rows('list');
        $('#list-rows .pagination [aria-current],#list-rows .page-number')?.focus({preventScroll:true});
        $('.listing').scrollIntoView({block:'start'});
        break;
      case 'density':toggleDensity($('#density-menu').hidden);break;
      case 'set-density':
        view.density=value;theme();$('.density').outerHTML=densityMenu();$('.density > .tool').focus();
        persistView();break;
      case 'theme':
        await saveSettings({...settings,theme:document.documentElement.dataset.theme==='light'?'dark':'light'});break;
      case 'settings':openSettings();break;
      case 'check-release':await checkRelease(true);break;
      case 'token-help': {
        const help=$('#token-help');
        help.hidden=!help.hidden;
        el.setAttribute('aria-expanded',String(!help.hidden));
        break;
      }
      case 'pref-tab':selectTab(value);break;
      case 'manage-rules':editRules(!$('#rule-editor'));break;
      case 'cancel-rules':editRules(false);break;
      case 'add-rule':
        $('.rule-rows').insertAdjacentHTML('beforeend',ruleRow());
        $('.rule-row:last-child input').focus();break;
      case 'delete-rule':el.closest('.rule-row').remove();break;
      case 'detail':detailDrawer(value,area);break;
      case 'copy':
        try {await navigator.clipboard.writeText('https://github.com/'+value);notice(t('链接已复制','Link copied'));}
        catch {notice(t('复制失败，请从仓库链接手动复制','Copy unavailable. Use the repository link.'));}
        break;
      case 'close':modal.close();break;

      case 'choose':
        if (view[area+field]!==value) {
          view[area+field]=value;
          if (area==='watch') $('.watch .metrics').outerHTML=segmented('watch','Metric',metrics,label,'metrics');
          change(area);
        }
        break;
      case 'card':
        if (value==='3') navigate('favorites');
        else if (value==='2') $('.listing').scrollIntoView({behavior:'smooth'});
        else if (view.topMetric!==metrics[+value]) {view.topMetric=metrics[+value];change('top');}
        break;
      case 'reset':
        query=remote=local='';filterOpen=false;
        view[value+'Language']='all';
        if (value==='list') view.listCategory='all';
        bar();change(value);break;
      case 'clear-text':
        listPage=1;
        query='';$('#q').value='';
        if (value===activeArea()) local='';
        content();break;
      case 'clear-lang':view[value+'Language']='all';change(value);break;
      case 'filter-text': {
        filterOpen=!filterOpen;
        if (!filterOpen) {local='';listPage=1;}
        const draft=$('#rule-editor');
        $('.listing').outerHTML=table(activeArea());
        if (draft) mountRules(draft);
        if (filterOpen) $('#local').focus();
        else $('.toolbar [data-action=filter-text]').focus();
        break;
      }
      case 'filter':dialog('filter',t('筛选','Filters'),
        (remote?'':select('category',t('分类','Category'),value==='apps'?ids().slice(1):ids(),view[value+'Category'],category))+
        select('lang',t('仓库语言','Repository language'),languages,view[value+'Language'],langLabel),value,t('应用','Apply'));break;
      case 'method':methodology();break;
      case 'new-folder':case 'edit-folder':folderEditor(value);break;
      case 'delete-folder':
        if (value==='未分类' && favorites.some(r=>r.category===value)) return notice(t('请先移动未分类的收藏','Move the unsorted favorites first'));
        dialog('delete-folder',t('删除收藏夹','Delete folder'),'<p>'+esc(value)+' · '+
          t('其中的仓库将移至未分类。','Saved repositories will move to Unsorted.')+'</p>',value,t('删除','Delete'));break;
      case 'favorite':favoriteDialog(value);break;
      case 'use-folder': {
        const input=modal.querySelector('input[name=name]');
        input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));break;
      }
      case 'remove':
        await updateLibrary({favorites:favorites.filter(r=>r.fullName!==value)});
        modal.close();notice(t('已移除收藏','Removed from favorites'));break;
      case 'defaults':openSettings(true);break;
      case 'clear':
        await send('clear');
        invalidate();
        notice(t('已清除查询缓存，历史快照已保留','Results cleared. History retained.'));break;
      case 'snapshot': {
        el.disabled=true;
        try {
          const result=await send('snapshot');
          invalidate();
          refresh();
          notice((result.partial?t('部分快照已更新','Partial snapshot'):t('已更新快照','Snapshot saved'))+' · '+result.recorded);
        } finally { el.disabled=false; }
        break;
      }
    }
  }
  function report(e) {
    const message=errorText(e?.code && typeof e.code==='string'?e:{code:'storage'});
    if (modal.open) $('#validation').textContent=message;
    else notice(message);
  }
  document.addEventListener('pointerdown',event=>{
    // Saving on blur can replace the chip before the browser dispatches its click.
    if (wordDraft!==null && event.target.closest('.watch .board-meta button')) event.preventDefault();
  });
  document.addEventListener('click',event=>{
    const el=event.target.closest('button[data-action]');
    if (!event.target.closest('.density')) toggleDensity(false);
    if (editingWords && !event.target.closest('.watch .board-meta')) {
      editingWords=false;
      paintWords();
    }
    if (el && wordDraft!==null && el.closest('.watch .board-meta')) {
      updateWords().then(()=>act(el)).catch(report);
    } else if (el) act(el).catch(report);
    else if (!event.target.closest('a') && event.target.closest('[data-name]') && !window.getSelection()?.toString()) {
      const {name,area}=event.target.closest('[data-name]').dataset;
      detailDrawer(name,area);
    }
    if (event.target===modal) modal.close();
  });
  document.addEventListener('error',event=>{
    if (event.target instanceof HTMLImageElement) event.target.remove();
  },true);
  document.addEventListener('submit',event=>{
    event.preventDefault();
    if (event.target.id==='editor'||event.target.id==='rule-editor') {
      const save=event.target.id==='editor'?submit:saveRules;
      const submitButton=event.target.querySelector('[type=submit]');
      submitButton.disabled=true;
      save(event.target).catch(report).finally(()=>submitButton.disabled=false);
    } else if (event.target.id==='search' && visible().length) {
      remote=clean(query);
      local=query='';filterOpen=false;
      $('#q').value='';
      if (view.nav==='overview') {
        $('#top-rows').innerHTML=rows('top');
        $('#watch-rows').innerHTML=rows('watch');
      }
      change(activeArea());
      $('.listing').scrollIntoView({behavior:'smooth'});
    }
  });
  document.addEventListener('focusout',e=>{
    if (e.target.id==='word-input' && wordDraft!==null) updateWords().catch(report);
  });
  document.addEventListener('wheel',e=>{
    const chips=e.target.closest?.('.chips,.platforms');
    if (!chips || e.deltaX || !e.deltaY || chips.scrollWidth<=chips.clientWidth) return;
    const previous=chips.scrollLeft;
    chips.scrollLeft+=e.deltaY;
    if (previous!==chips.scrollLeft) e.preventDefault();
  },{passive:false});
  document.addEventListener('input',event=>{
    if (event.target.id==='word-input') {wordDraft=event.target.value;return;}
    const schedule=schedules.find(([name])=>name===event.target.name);
    if (schedule) enableSchedule(schedule);
    if (event.target.closest('.schedule')) {
      event.target.closest('.schedule').querySelector('.duration input').removeAttribute('aria-invalid');
      $('#validation').textContent='';
    }
    if (event.target.name==='forget') modal.querySelector('[name=githubToken]').disabled=event.target.checked;
    if (event.target.id==='sample') updateSample();
    if (event.target.id==='q') {
      listPage=1;
      boardPage.top=boardPage.watch=1;
      query=event.target.value;
      if (!visible().length) content();
      else for (const area of visible()) $('#'+area+'-rows').innerHTML=rows(area);
    }
    if (event.target.name==='name' && activeModal?.type==='favorite') {
      for (const el of modal.querySelectorAll('.chip')) el.classList.toggle('selected',el.dataset.value===event.target.value.trim());
    }
    if (event.target.id==='local') { listPage=1;local=event.target.value;$('#'+activeArea()+'-rows').innerHTML=rows(activeArea()); }
  });
  document.addEventListener('toggle',event=>{
    const details=event.target;
    if (!details.matches?.('.partial-note') || !details.isConnected) return;
    if (details.open) partialOpen.add(details.dataset.area);
    else partialOpen.delete(details.dataset.area);
  },true);
  document.addEventListener('keydown',e=>{
    if (!modal.open && !e.isComposing && (wordDraft!==null||editingWords)) {
      if (e.key==='Escape') {
        e.preventDefault();wordDraft=null;editingWords=false;paintWords();return;
      }
      if (e.key==='Enter' && e.target.id==='word-input') {
        e.preventDefault();updateWords().catch(report);return;
      }
    }
    if (!modal.open && !e.isComposing && e.key==='Escape' && $('#rule-editor')) {
      e.preventDefault();editRules(false);return;
    }
    if (e.target.matches?.('.page-number') && e.key==='Enter' && !e.isComposing) {
      e.preventDefault();
      const {area,pages}=e.target.dataset;
      const n=Number(e.target.value);
      if (Number.isInteger(n) && n>=1 && n<=Number(pages)) {
        if (area==='list') listPage=n;
        else boardPage[area]=n;
        $('#'+area+'-rows').innerHTML=rows(area);
        $('#'+area+'-rows .page-number')?.focus({preventScroll:true});
      } else {
        e.target.value=boardPage[area];
        e.target.select();
      }
      return;
    }
    if (e.target.matches?.('[role=tab]') && ['ArrowRight','ArrowLeft','Home','End'].includes(e.key)) {
      const step=e.key==='ArrowRight'?1:-1;
      const count=modal.querySelectorAll('.pref-tabs [role=tab]').length;
      selectTab(String(e.key==='Home'?0:e.key==='End'?count-1:(Number(e.target.dataset.value)+step+count)%count));
      e.preventDefault();return;
    }
    if ($('#density-menu')?.hidden===false) {
      if (e.key==='Escape') {
        toggleDensity(false);$('.density > .tool').focus();return;
      }
      if (e.key==='ArrowUp'||e.key==='ArrowDown') {
        const options=[...$('#density-menu').querySelectorAll('button')];
        const step=e.key==='ArrowUp'?-1:1;
        options[(options.indexOf(document.activeElement)+step+options.length)%options.length].focus();
        e.preventDefault();return;
      }
    }
    if (!modal.open && !e.isComposing && ((e.key==='/' && !e.target.matches?.('input,select,textarea')) ||
      ((e.metaKey||e.ctrlKey) && e.key.toLowerCase()==='k'))) {
      e.preventDefault();$('#q')?.focus();
    }
    if (e.key==='Escape' && !modal.open) {
      if (document.body.classList.contains('show-nav')) {toggleNavigation(false);$('#mobile-nav .drawer').focus();}
      else if (filterOpen && e.target.id==='local') $('.toolbar [data-action=filter-text]').click();
    }
  });
  function updateFavorites(totals) {
    for (const r of favorites) {
      const latest=totals?.[r.fullName];
      if (latest) [r.stars,r.forks]=latest;
    }
  }
  const library=[keys.favorites,keys.folders,keys.watch];
  document.addEventListener('focusin',e=>{if (!e.target.closest('.density')) toggleDensity(false);});
  async function reloadLibrary() {
    const before=JSON.stringify(words);
    const fresh=GP.state(await storage.get(library));
    ({favorites,folders,words}=fresh);
    updateFavorites(live?.rows);
    if (view.watchKeyword && !words.includes(view.watchKeyword)) view.watchKeyword='';
    if (view.nav==='overview' && before!==JSON.stringify(words)) refresh(['watch']);
    if (!folders.includes(view.favoriteCategory)) view.favoriteCategory='all';
    sidebar();content();
  }
  function newDay() {
    if (settings.autoRefresh) refresh();
    else {
      for (const id of visible()) {
        const p=panels[id];
        if (p?.ts) Object.assign(p,project(p,requestFor(id).spec),{stale:true});
      }
    }
    content();
    scheduleRefresh();
  }
  function scheduleRefresh() {
    clearInterval(timer);
    clearTimeout(rollover);
    if (settings.autoRefresh) timer=setInterval(()=>{
      if (!document.hidden) refresh();
    },settings.refreshMinutes*60000);
    const now=Date.now();
    renderedDay=GP.day(now);
    rollover=setTimeout(()=>{
      if (!document.hidden) newDay();
    },GP.periodStart('daily',GP.shift(now,1))-now+50);
  }
  async function init() {
    if (!storage) throw new Error('extension');
    const saved=await storage.get([...library,keys.settings,keys.view,keys.live]);
    live=saved[keys.live];
    ({settings,view,favorites,folders,words}=GP.state(saved));
    refresh();draw();scheduleRefresh();
    checkRelease(false);
    if (favorites.length) storage.get(keys.totals).then(data=>{
      updateFavorites(data[keys.totals]);
      if (view.nav==='favorites') content();
    }).catch(report);
    chrome.storage.onChanged?.addListener((changes,area)=>{
      if (area!=='local') return;
      if (changes[keys.live]) {
        live=changes[keys.live].newValue;
        updateFavorites(live?.rows);
        if (view.nav==='favorites') content();
        for (const id of visible()) {
          const p=panels[id];
          if (p?.loading || !p?.ts || !p.items.some(r=>live?.rows[r.fullName]?.[4]>(r.observedAt??p.ts))) continue;
          Object.assign(p,project(p,requestFor(id).spec));
          schedulePaint(id);
        }
      }
      for (const [key,{newValue}] of Object.entries(changes)) {
        if (!key.startsWith(keys.cache)) continue;
        if (!newValue) hot.delete(key);
        else {
          remember(key,newValue);
          for (const id of visible()) {
            const p=panels[id];
            if (!p?.loading && p?.key===key && p.page===1 && p.ts<newValue.ts) {
              load(id);
              schedulePaint(id);
            }
          }
        }
      }
    });
    narrow.addEventListener('change',()=>{toggleNavigation(false);bar();busyIndicator();});
    phone.addEventListener('change',()=>{bar();busyIndicator();});
    systemTheme.addEventListener('change',theme);
    document.addEventListener('visibilitychange',()=>{
      if (!document.hidden) {
        reloadLibrary().catch(report);
        if (renderedDay!==GP.day(Date.now())) newDay();
        else if (settings.autoRefresh) {
          const due=visible().filter(a=>!panels[a]?.loading && !GP.fresh(panels[a],settings));
          if (due.length) refresh(due);
        }
      }
    });
    appReady=true;
  }
  init().catch(()=>{
    if (!appReady) $('#content').innerHTML='<section class="surface empty">'+
      (storage?'无法读取扩展数据，请重新加载标签页。':'请在 Chrome 扩展管理页加载已解压的 GitPulse 文件夹。')+'</section>';
  });
})();
