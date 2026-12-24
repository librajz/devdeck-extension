'use strict';

globalThis.GPToolbox=(()=>{
  const {icon,esc}=Graphic;
  // Resolve only bundled files relative to this script, including in the offline preview.
  const loading=GPRuntime.flights();
  function bundle(file,symbol) {
    const src=new URL(file,document.currentScript?.src || document.URL).href;
    const ready=()=>!!globalThis[symbol];
    function load() {
      if (ready()) return Promise.resolve();
      return loading.run(src,()=>new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src=src;
        script.onload=script.onerror=()=>{
          script.remove();
          if (ready()) resolve();
          else reject(Error('bundle'));
        };
        document.head.append(script);
      }));
    }
    return {ready,load,symbol};
  }
  const controls=bundle('controls.js','GPPicker');
  const utilities=bundle('utilities.js','GPTools');
  const network=bundle('network.js','GPNetwork');
  const qr=bundle('qr-code.js','GPQR');
  const codec=bundle('codec.js','GPCodec');
  const codecPanel=bundle('codec-panel.js','GPCodecPanel');
  const tools=GPRuntime.registry([
    {id:'ip',icon:'globe',label:['IP 查询','IP'],title:['IP 查询','IP lookup'],
      needs:[utilities,network],panel:bundle('ip-panel.js','GPIPPanel')},
    {id:'time',icon:'clock-3',label:['时间转换','Time'],title:['时间转换','Time converter'],
      needs:[utilities,controls],panel:bundle('time-panel.js','GPTimePanel')},
    {id:'qr',icon:'qr-code',label:['二维码','QR code'],
      needs:[utilities,controls,qr],panel:bundle('code-panel.js','GPCodePanel')},
    {id:'json',icon:'braces',label:['JSON','JSON'],title:['JSON 工具箱','JSON tools'],
      needs:[codec],panel:codecPanel},
    {id:'speed',icon:'gauge',label:['网速测试','Speed'],title:['网速测试','Speed test'],
      needs:[utilities,network,controls],panel:bundle('speed-panel.js','GPSpeedPanel')},
    {id:'base64',icon:'code',label:['Base64','Base64'],title:['Base64 转换','Base64 converter'],
      needs:[codec],panel:codecPanel}
  ]);
  function save(blob,name) {
    const a=document.createElement('a');
    a.download='GitPulse-'+name;
    a.href=URL.createObjectURL(blob);
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function tabs(t) {
    return tools.list.map(({id,icon,label})=>[id,icon,t(...label)]);
  }
  function open(modal,initial,t) {
    if (!tools.list.some(entry=>entry.id===initial)) return;
    const action=(key,text,cls='soft')=>'<button type="button" class="'+cls+'" data-op="'+key+'">'+text+'</button>';
    const copy=icon('copy',15)+t('复制','Copy');
    const title=t('快捷工具','Quick tools');
    const items=tabs(t);
    const names=Object.fromEntries(tools.list.map(({id,title,label})=>[id,t(...(title||label))]));
    modal.className='toolbox';
    modal.innerHTML='<article><nav class="tool-rail" id="tool-rail" aria-label="'+title+'"><h2>'+icon('layout-grid',18)+title+'</h2>'+
      '<div class="tool-tabs">'+items.map(([id,symbol,name])=>
        '<button type="button" class="utility-tab" data-op="'+id+'" title="'+names[id]+'" aria-label="'+names[id]+'">'+icon(symbol,18)+'<span>'+name+'</span></button>').join('')+'</div></nav>'+
      '<section class="tool-main"><div class="modal-title"><button type="button" class="tool rail-trigger" aria-label="'+title+'" aria-expanded="false" aria-controls="tool-rail">'+icon('menu')+'</button>'+
      '<h2 id="modal-title"></h2>'+
      '<button class="tool" data-action="close" aria-label="'+t('关闭','Close')+'">'+icon('x')+'</button></div>'+
      '<div class="tool-body"></div><div id="validation" role="status"></div></section></article>';
    const root=modal.querySelector('article'),body=root.querySelector('.tool-body');
    const trigger=root.querySelector('.rail-trigger');
    function menu(open) {
      root.classList.toggle('rail-open',open);
      trigger.setAttribute('aria-expanded',String(open));
      if (open) root.querySelector('.utility-tab[aria-pressed=true]')?.focus();
    }
    trigger.onclick=()=>menu(!root.classList.contains('rail-open'));
    root.onpointerdown=e=>{if (!e.target.closest('.tool-rail,.rail-trigger')) menu(false);};
    root.onkeydown=e=>{
      if (e.key==='Escape' && root.classList.contains('rail-open')) {
        e.preventDefault();menu(false);trigger.focus();return;
      }
      if (!e.target.matches('.utility-tab') || !['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
      const buttons=[...root.querySelectorAll('.utility-tab')];
      const index=buttons.indexOf(e.target)+(e.key==='ArrowDown'?1:-1);
      e.preventDefault();
      buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+buttons.length)%buttons.length].focus();
    };
    const notice=root.querySelector('#validation');
    let active,revision=0;
    const panels=Object.create(null);
    function closePanel(panel) {
      if (!panel) return;
      try {panel.dispose?.();} catch {}
      try {globalThis.GPPicker?.clear(panel.pane);} catch {}
    }
    function hide() {
      try {panels[active]?.hide?.();} catch {closePanel(panels[active]);delete panels[active];}
    }
    function create({id,panel}) {
      const pane=document.createElement('div');
      pane.className=id+'-panel';
      body.replaceChildren(pane);
      const get=selector=>pane.querySelector(selector);
      const message=(text='',ok=false)=>{
        if (!root.isConnected || active!==id) return;
        notice.classList.toggle('success',ok);
        notice.textContent=text;
      };
      async function write(text) {
        if (!text) return;
        try {await navigator.clipboard.writeText(text);message(t('已复制','Copied'),true);}
        catch {message(t('复制失败，请手动复制。','Select and copy the text manually.'));}
      }
      const picker=(name,title,options,value)=>'<div class="picker'+(options?'':' zone-picker')+'" data-name="'+name+
        '" data-title="'+esc(title)+'" data-options="'+esc(JSON.stringify(options))+'" data-initial="'+esc(value)+
        '" data-placeholder="'+t('搜索时区','Find zone')+'" data-empty="'+t('没有匹配的时区','No matching zone')+'"></div>';
      try {
        const init=globalThis[panel.symbol];
        return {pane,...init({pane,get,t,message,write,save,picker,copy,action})};
      } catch (error) {
        closePanel({pane});
        throw error;
      }
    }
    async function show(id) {
      if (root.classList.contains('rail-open')) {menu(false);trigger.focus();}
      if (active===id || !Object.hasOwn(names,id)) return;
      const entry=tools.get(id);
      hide();
      notice.textContent='';
      active=id;
      const current=++revision;
      const expired=()=>current!==revision || !root.isConnected || !modal.open;
      modal.dataset.tool=id;
      root.querySelector('#modal-title').textContent=names[id];
      for (const b of root.querySelectorAll('.utility-tab')) b.setAttribute('aria-pressed',String(b.dataset.op===id));
      try {
        const missing=[...entry.needs,entry.panel].filter(dep=>!dep.ready());
        if (missing.length) {
          body.replaceChildren();
          await Promise.all(missing.map(dep=>dep.load()));
          if (expired()) return;
        }
        const panel=panels[id]??=create(entry);
        if (!panel.pane.isConnected) body.replaceChildren(panel.pane);
        body.scrollTop=0;
        panel.show?.();
      } catch {
        if (expired()) return;
        hide();
        closePanel(panels[id]);
        delete panels[id];
        active=null;
        const retry=document.createElement('button');
        retry.className='soft';
        retry.textContent=t('加载失败，重试','Failed to load. Retry');
        retry.onclick=()=>show(id);
        body.replaceChildren(retry);
      }
    }
    root.querySelector('.tool-tabs').onclick=e=>{
      const button=e.target.closest('[data-op]');
      if (button) show(button.dataset.op);
    };
    root.onpaste=e=>{
      if (!body.contains(e.target)) panels[active]?.pane.onpaste?.(e);
    };
    modal.addEventListener('close',()=>{
      revision++;
      hide();
      for (const panel of Object.values(panels)) closePanel(panel);
      root.remove();
    },{once:true});
    if (!modal.open) modal.showModal();
    show(initial);
  }

  return {open,tabs,controls:controls.load};
})();
