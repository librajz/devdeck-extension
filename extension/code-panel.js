'use strict';

globalThis.GPCodePanel=({pane,get,t,message,write,save,picker,action})=>{
  const {icon}=Graphic;
  const {payload,paintCode,svg,readCode,logoImage}=GPTools;
  const types={text:t('文本','Text'),url:t('网址','URL'),wifi:'Wi-Fi',card:t('名片','Contact'),phone:t('电话','Call'),
    sms:t('短信','SMS'),email:t('邮件','Mail'),batch:t('批量生码','Batch')};
  const field=(key,label,placeholder='',type='text')=>'<label>'+label+'<input data-key="'+key+'" type="'+type+
    '" placeholder="'+placeholder+'" spellcheck="false" maxlength="1024" autocomplete="off"></label>';
  const area=(key,label,hint,rows=5)=>'<label>'+label+'<textarea class="tool-input" data-key="'+key+'" rows="'+rows+
    '" maxlength="100000" spellcheck="false" placeholder="'+hint+'"></textarea></label>';
  const phone=field('phone',t('电话号码','Phone number'),'+86 …','tel');
  const url=field('url',t('网址','URL'),'https://example.com','url');
  const email=field('email',t('电子邮箱','Email'),'name@example.com','email');
  const fields={
    text:area('text',t('文本内容','Content'),t('输入内容生成二维码','Type to generate')),
    url,
    wifi:field('ssid',t('网络名称','Network name'),'SSID')+
      '<div class="wifi-pass">'+field('pass',t('密码','Password'),'','password')+action('reveal',icon('eye',16),'tool')+'</div>'+
      picker('security',t('加密方式','Security'),[['WPA','WPA / WPA2'],['WEP','WEP'],['nopass',t('无密码','Open')]],'WPA')+
      '<label class="qr-check"><input type="checkbox" data-key="hidden">'+t('隐藏网络','Hidden network')+'</label>'+
      '<p>'+t('扫码可见密码，请谨慎分享。','Anyone who scans the code can read the password.')+'</p>',
    card:field('name',t('姓名','Name'))+field('org',t('单位','Company'))+field('title',t('职位','Title'))+phone+email+url,
    phone,sms:phone+area('body',t('短信内容','Message'),'',3),
    email:email+field('subject',t('主题','Subject'))+area('body',t('正文','Message'),'',3),
    batch:area('text',t('批量文本或网址','Texts or URLs'),t('每行一个，最多 100 行','One per line, up to 100'))};
  const themes=[
    [t('经典','Classic'),'#101928','#ffffff','#101928'],[t('海蓝','Ocean'),'#123484','#f3faff','#0064ae'],
    [t('松石','Jade'),'#064739','#f0fff7','#00735b'],[t('紫罗兰','Violet'),'#42167b','#faf5ff','#6741c1'],
    [t('莓果','Berry'),'#681343','#fff4f7','#b21648'],[t('琥珀','Amber'),'#54270b','#fffae9','#9d440b']
  ];
  const shapes=[['square',t('方块','Square')],['round',t('圆角','Rounded')],['dot',t('圆点','Dots')],['bar',t('胶囊','Pills')]];
  const options={level:'M',size:'800',margin:'4',shape:'square',ink:'#101928',paper:'#ffffff',accent:'#101928',logo:null};
  const palettes='<div class="qr-palettes">'+themes.map(([title,ink,paper,accent],i)=>
    '<button type="button" data-op="theme-'+i+'" style="--ink-swatch:'+ink+';--paper-swatch:'+paper+';--accent-swatch:'+accent+'" aria-label="'+title+'" title="'+title+'">'+icon('qr-code',21)+'</button>').join('')+'</div>';
  const dots='<div class="qr-shapes">'+shapes.map(([key,title])=>action('shape-'+key,'<i class="'+key+'"></i>'+title,'')).join('')+'</div>';
  const select=(key,label,items)=>picker(key,label,items,options[key]);
  const color=(key,label)=>'<label>'+label+'<span class="color-field"><input type="color" data-color="'+key+'" value="'+options[key]+'"><code>'+options[key]+'</code></span></label>';
  const file=(key)=>'<input type="file" hidden id="'+key+'" accept="image/png,image/jpeg,image/webp">';
  pane.innerHTML='<div class="code-types">'+Object.entries(types).map(([k,v])=>action('type-'+k,v,'')).join('')+'</div>'+
    '<div class="qr-layout"><div class="qr-input"><div class="code-fields"></div>'+
    '<div class="tool-line">'+action('copy-text',icon('copy',14)+t('复制内容','Copy content'))+action('reset',t('清空','Clear'),'link')+
    '<small class="byte-size"></small></div><div class="style-area"><h3>'+t('二维码样式','Appearance')+'</h3>'+
    '<button type="button" class="style-toggle" data-op="style" aria-expanded="false">'+t('二维码样式','Appearance')+icon('chevron-down',16)+'</button>'+
    palettes+dots+'<div class="qr-style">'+color('ink',t('前景色','Foreground'))+color('accent',t('定位点','Finders'))+color('paper',t('背景色','Background'))+
    select('level',t('容错率','Correction'),[['L','L · 7%'],['M','M · 15%'],['Q','Q · 25%'],['H','H · 30%']])+
    select('size',t('尺寸','Size'),[400,600,800,1024,1600,2048].map(n=>[String(n),n+' px']))+
    select('margin',t('留白','Margin'),[4,5,6,8,10,12].map(n=>[String(n),n+t(' 格',' cells')]))+
    '<div class="logo-box">'+action('logo',icon('plus',15)+t('添加 Logo','Add logo'))+'</div></div>'+
    '<p class="logo-tip" hidden>'+t('已启用 H 级容错，请试扫。','Logo uses high correction. Test before sharing.')+'</p></div></div>'+
    '<div class="qr-preview"><div class="qr-surface"><div class="qr-placeholder">'+icon('qr-code',60)+'<span>'+t('等待输入','Enter content')+'</span></div>'+
    '<canvas hidden aria-label="'+t('二维码预览','QR preview')+'"></canvas></div><small class="qr-info"></small>'+
    action('download',t('下载 PNG','Save PNG'),'primary')+'<div class="qr-extras">'+action('vector',t('下载 SVG','Save SVG'))+
    action('copy-image',t('复制图片','Copy image'))+'</div></div></div>'+
    file('scan-file')+file('logo-file')+action('file',icon('qr-code',20)+t('图片解码 · 选择、拖入或粘贴','Decode · Choose, drop or paste'),'file-drop');
  const editor=get('.code-fields'),canvas=get('canvas'),download=get('[data-op=download]');
  const drafts={};
  let type,code,content='',lines=[],job=0,building=false;
  const errors={url:t('请输入有效的 HTTP 或 HTTPS 网址。','Enter an HTTP or HTTPS URL.'),
    pass:t('请输入密码或选择无密码。','Enter a password or choose Open.'),email:t('请检查邮箱地址。','Check the email.'),
    phone:t('请检查电话号码。','Check the phone number.'),contrast:t('对比度不足，请使用深色前景和浅色背景。','Choose darker ink and a lighter background.'),
    size:t('请增大图片尺寸。','Choose a larger size.'),batch:t('批量生成最多支持 100 行。','Up to 100 lines.'),
    file:t('请选择 10 MB 以内的 PNG、JPG 或 WebP 图片。','Use PNG, JPG or WebP up to 10 MB.')};
  const tooLong=t('内容过长，请缩短内容或降低容错率。','Shorten the content or reduce correction.');
  function cancel() {job++;building=false;download.disabled=!code;}
  function render() {
    cancel();
    message();
    themes.forEach(([,ink,paper,accent],i)=>get('[data-op=theme-'+i+']').setAttribute('aria-pressed',
      String(ink===options.ink && paper===options.paper && accent===options.accent)));
    for (const [shape] of shapes) get('[data-op=shape-'+shape+']').setAttribute('aria-pressed',String(options.shape===shape));
    const batch=type==='batch';
    content='';
    code=null;
    const data=drafts[type];
    try {
      content=payload(type,data);
      if (batch) {
        lines=content.split(/\r?\n/).filter(s=>s.trim());
        if (lines.length>100) throw Error('batch');
        content=lines[0]||'';
      }
      if (content.trim()) code=paintCode(canvas,content,options);
    } catch (e) {message(errors[e.message]||tooLong);}
    canvas.hidden=!code;
    get('.qr-placeholder').hidden=!!code;
    get('[data-op=copy-text]').disabled=!content;
    download.disabled=get('[data-op=vector]').disabled=get('[data-op=copy-image]').disabled=!code;
    get('.qr-extras').hidden=batch;
    download.textContent=batch?t('下载 ZIP','Save ZIP')+' ('+lines.length+')':t('下载 PNG','Save PNG');
    get('.byte-size').textContent=batch?lines.length+t(' 条',' codes'):new Blob([content]).size+t(' 字节',' bytes');
    get('.qr-info').textContent=code?(batch?t('首条预览 · ','First · '):'')+'V'+code.version+' · '+code.side+' × '+code.side+' · '+code.size+' px':'';
  }
  function change(name) {
    type=name;
    for (const b of pane.querySelectorAll('.code-types button')) b.setAttribute('aria-pressed',String(b.dataset.op==='type-'+type));
    GPPicker.clear(editor);
    editor.className='code-fields form-'+type;
    const data=drafts[type]??={};
    editor.innerHTML=fields[type];
    for (const el of editor.querySelectorAll('[data-key]')) {
      const value=data[el.dataset.key];
      if (el.type==='checkbox') el.checked=!!value;
      else el.value=value??'';
    }
    if (type==='wifi') {
      get('.picker[data-name=security]').dataset.initial=data.security||'WPA';
      get('.wifi-pass').hidden=data.security==='nopass';
      get('[data-op=reveal]').ariaLabel=t('显示或隐藏密码','Toggle password');
    }
    GPPicker.mount(pane);
    render();
  }
  function logo(img) {
    options.logo=img;
    get('.logo-tip').hidden=!img;
    get('[data-op=logo]').innerHTML=img?t('移除 Logo','Remove logo'):icon('plus',15)+t('添加 Logo','Add logo');
    const level=get('[data-name=level]');
    GPPicker.clear(level);
    level.dataset.initial=img?'H':options.level;
    GPPicker.mount(pane);
    GPPicker.disable(level,!!img);
    render();
  }
  async function load(file,mark=false) {
    if (!file) return;
    cancel();
    const token=job;
    message(t('正在读取图片…','Reading image…'),true);
    try {
      const result=await (mark?logoImage(file):readCode(file));
      if (job!==token) return;
      if (mark) return logo(result);
      drafts.text={text:result};
      change('text');
      message(t('解码成功，内容已填入文本框。','Decoded into the text field.'),true);
    } catch (e) {
      if (job===token) message(errors[e.message]||t('请使用更清晰的完整二维码图片。','Try a clear, uncropped QR image.'));
    }
  }
  const png=source=>new Promise((resolve,reject)=>source.toBlob(blob=>blob?resolve(blob):reject(Error('png')),'image/png'));
  async function archive() {
    if (building) return;
    building=true;
    download.disabled=true;
    const token=++job,files={},target=document.createElement('canvas');
    let n=0;
    try {
      for (const line of lines) {
        download.textContent=++n+' / '+lines.length;
        paintCode(target,line,options);
        const blob=await png(target);
        files[String(n).padStart(3,'0')+'.png']=new Uint8Array(await blob.arrayBuffer());
        if (job!==token) return;
      }
      save(new Blob([GPQR.archive(files)],{type:'application/zip'}),'QR.zip');
    } catch (e) {if (job===token) message('#'+n+' · '+(errors[e.message]||tooLong));}
    finally {
      if (job===token) {
        building=false;
        download.disabled=false;
        download.textContent=t('下载 ZIP','Save ZIP')+' ('+lines.length+')';
      }
    }
  }
  pane.addEventListener('pick',e=>{
    const {name,value}=e.detail;
    if (name==='security') {
      drafts.wifi.security=value;
      get('.wifi-pass').hidden=value==='nopass';
    } else options[name]=value;
    render();
  });
  pane.oninput=e=>{
    const el=e.target,{key,color}=el.dataset;
    if (key) drafts[type][key]=el.type==='checkbox'?el.checked:el.value;
    else if (color) el.nextElementSibling.textContent=options[color]=el.value;
    else return;
    render();
  };
  pane.onclick=async e=>{
    const op=e.target.closest('[data-op]')?.dataset.op;
    if (!op) return;
    if (op.startsWith('type-')) return change(op.slice(5));
    if (op.startsWith('shape-')) {options.shape=op.slice(6);return render();}
    if (op.startsWith('theme-')) {
      const [,ink,paper,accent]=themes[Number(op.slice(6))];
      Object.assign(options,{ink,paper,accent});
      for (const field of get('.qr-style').querySelectorAll('[data-color]')) {
        field.nextElementSibling.textContent=field.value=options[field.dataset.color];
      }
      return render();
    }
    switch (op) {
      case 'style':{
        const toggle=get('.style-toggle');
        toggle.setAttribute('aria-expanded',String(toggle.getAttribute('aria-expanded')!=='true'));
        return;
      }
      case 'reset':drafts[type]={};return change(type);
      case 'copy-text':return write(type==='batch'?drafts.batch.text:content);
      case 'reveal':{
        const pass=get('[data-key=pass]');
        pass.type=pass.type==='password'?'text':'password';
        get('[data-op=reveal]').innerHTML=icon(pass.type==='password'?'eye':'eye-off',16);
        return;
      }
      case 'file':return get('#scan-file').click();
      case 'logo':return options.logo?logo(null):get('#logo-file').click();
      case 'download':
        if (type==='batch') return archive();
        try {save(await png(canvas),'QR.png');} catch {message(t('图片导出失败。','Could not export image.'));}
        return;
      case 'vector':return save(new Blob([svg(code)],{type:'image/svg+xml'}),'QR.svg');
      case 'copy-image':
        try {
          await navigator.clipboard.write([new ClipboardItem({'image/png':png(canvas)})]);
          message(t('已复制图片','Image copied'),true);
        } catch {message(t('无法复制，请下载图片。','Could not copy. Save the image instead.'));}
    }
  };
  pane.onchange=e=>{
    if (e.target.type!=='file') return;
    load(e.target.files[0],e.target.id==='logo-file');
    e.target.value='';
  };
  pane.ondragover=e=>e.preventDefault();
  pane.ondrop=e=>{e.preventDefault();load(e.dataTransfer.files[0]);};
  pane.onpaste=e=>{
    if (!e.clipboardData.files.length) return;
    e.preventDefault();
    load(e.clipboardData.files[0]);
  };
  change('text');
  return {show:render,hide:cancel};
};
