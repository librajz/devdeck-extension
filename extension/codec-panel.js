'use strict';

globalThis.GPCodecPanel=({pane,get,t,message,write,save,action})=>{
  const {parse,format,convert,encode,decode,utf8}=GPCodec;
  const {icon,esc}=Graphic;
  const json=pane.classList.contains('json-panel');
  const label=json?'JSON':'Base64';
  const modes=json?[['format',t('格式化','Format')],['minify',t('压缩','Minify')],['sort',t('键名排序','Sort keys')],
    ['check',t('校验','Validate')],['escape',t('转义','Escape')],['unescape',t('反转义','Unescape')]]:
    [['encode',t('编码','Encode')],['decode',t('解码','Decode')]];
  const tool=(id,symbol,title)=>'<button type="button" class="tool" data-op="'+id+'" title="'+title+'" aria-label="'+title+'">'+icon(symbol,16)+'</button>';
  const flag=(name,desc,checked='')=>'<label><input type="checkbox" id="'+name+'" '+checked+'>'+desc+'</label>';
  const choices=flag('urlsafe',t('URL 安全','URL safe'))+flag('padding',t('保留填充','Padding'),'checked')+flag('uri','Data URI');
  pane.innerHTML='<div class="codec-bar">'+modes.map(([id,name])=>action(id,name,'')).join('')+(json?'':choices)+'</div>'+
    '<div class="editor-pair"><div class="editor-box"><div class="editor-head"><b>'+t('输入','Input')+'</b>'+
    '<small class="input-info"></small>'+tool('file','folder',t('打开文件','Open file'))+tool('clear','trash',t('清空','Clear'))+
    '<input type="file" hidden '+(json?'accept=".txt,.json"':'')+'></div>'+
    '<textarea aria-label="'+t('输入','Input')+'" class="source" spellcheck="false" autocomplete="off" maxlength="'+(json?2000000:15000000)+
    '" placeholder="'+(json?t('粘贴 JSON 或拖入文件（≤ 2 MB）','Paste JSON or drop a file (≤ 2 MB)'):t('输入文本、Base64 或拖入文件（≤ 10 MB）','Enter text, Base64 or drop a file (≤ 10 MB)'))+'"></textarea></div>'+
    '<div class="editor-box"><div class="editor-head"><b>'+t('结果','Output')+'</b><small class="output-info"></small>'+
    (json?'<div class="inline-switch">'+tool('source','code',t('文本','Text'))+tool('tree','list',t('树形','Tree'))+'</div>':
      tool('use','rotate-ccw',t('用作输入','Use as input')))+tool('copy-result','copy',t('复制','Copy'))+
    tool('save-result','download',t('下载','Download'))+'</div>'+
    '<textarea class="target" aria-label="'+t('输出','Output')+'" spellcheck="false" readonly placeholder="'+t('转换结果','Result')+'"></textarea>'+
    '<div class="json-tree" hidden></div></div></div><div class="codec-status" role="status"></div>';
  const input=get('.source'),output=get('.target'),tree=get('.json-tree'),fileInput=get('input[type=file]');
  const op=key=>get('[data-op="'+key+'"]');
  const feedback=get('.codec-status');
  const encoder=new TextEncoder();
  let binary,uploaded,mime,treeMode=false,parsed,lastOp=modes[0][0],job=0,timer;
  const length=bytes=>bytes.toLocaleString()+t(' 字节',' bytes');
  const pressed=(id,on)=>op(id).setAttribute('aria-pressed',String(on));
  function status(text='',bad=false) {
    feedback.textContent=text;
    feedback.classList.toggle('bad',bad);
  }
  function clearOutput() {
    binary=null;
    parsed=null;
    tree.replaceChildren();
    tree.hidden=true;
    output.hidden=false;
    output.value=get('.output-info').textContent='';
    if (!json) op('use').disabled=true;
    op('copy-result').disabled=op('save-result').disabled=true;
    status();
    message();
  }
  function drawTree() {
    tree.replaceChildren();
    const filter=document.createElement('input');
    filter.placeholder=t('查找键名或值','Find keys or values');
    const content=document.createElement('div');
    tree.append(filter,content);
    function update() {
      const q=filter.value.trim().toLowerCase();
      let shown=0;
      function row(item,name,path,depth) {
        if (shown>=600) return '';
        const title=name==null?'$':name;
        const hit=!q || title.toLowerCase().includes(q) || (!item.entries && item.token.toLowerCase().includes(q));
        if (!item.entries && !hit) return '';
        const key=!path?'$':'<button class="path-copy" data-pointer="'+esc(path)+'" title="'+t('复制 JSON 指针','Copy JSON pointer')+'">'+esc(title)+'</button>';
        if (!item.entries) {
          shown++;
          return '<div>'+key+' <code>'+esc(item.token)+'</code></div>';
        }
        let children='';
        const entries=lastOp==='sort' && item.token==='{'?[...item.entries].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0):item.entries;
        for (const entry of entries) {
          if (shown>=600) break;
          children+=row(entry.value,entry.name,path+'/'+entry.name.replaceAll('~','~0').replaceAll('/','~1'),depth+1);
        }
        if (!hit && !children) return '';
        shown++;
        return '<details '+(depth<2||q?'open':'')+'><summary>'+key+' <small>'+item.token+item.entries.length+item.end+'</small></summary>'+children+'</details>';
      }
      content.innerHTML=row(parsed.root,null,'',0) || '<small>'+t('没有匹配项','No matches')+'</small>';
      if (shown>=600) content.append(t('仅显示前 600 项，可继续搜索。','Showing up to 600 entries. Refine your search.'));
    }
    filter.oninput=update;
    update();
  }
  function display() {
    if (!json) return;
    op('tree').disabled=['escape','unescape'].includes(lastOp);
    pressed('tree',treeMode);
    pressed('source',!treeMode);
    tree.hidden=!treeMode||!parsed;
    output.hidden=!tree.hidden;
    if (!tree.hidden) drawTree();
  }
  function run(name=lastOp) {
    clearTimeout(timer);
    timer=null;
    lastOp=name;
    for (const [id] of modes) pressed(id,id===name);
    if (!json) {
      get('#uri').disabled=name==='decode';
      get('#urlsafe').disabled=get('#padding').disabled=name==='decode'||get('#uri').checked;
    } else if (['escape','unescape'].includes(name)) treeMode=false;
    clearOutput();
    display();
    const sourceBytes=uploaded||encoder.encode(input.value);
    get('.input-info').textContent=length(sourceBytes.length);
    if (!input.value && !uploaded) return;
    try {
      if (json) {
        if (name==='escape'||name==='unescape') {
          output.value=convert(input.value,name);
          treeMode=false;
          status(t('转换完成','Converted'));
        } else {
          parsed=parse(input.value);
          output.value=name==='check'?input.value:format(parsed.root,name==='minify'?0:2,name==='sort');
          const suffix=parsed.duplicates?t(' · 重复键 ',' · Repeated keys ')+parsed.duplicates:'';
          status(t('JSON 有效 · ','Valid JSON · ')+parsed.count+t(' 个节点',' nodes')+suffix);
        }
        display();
      } else if (name==='encode') {
        const bytes=sourceBytes;
        const dataURI=get('#uri').checked;
        const head=dataURI?'data:'+(mime||'text/plain;charset=utf-8')+';base64,':'';
        output.value=head+encode(bytes,!dataURI && get('#urlsafe').checked,dataURI || get('#padding').checked);
        status(t('编码完成','Encoded')+' · '+length(bytes.length));
      } else {
        binary=decode(uploaded?utf8(uploaded):input.value);
        if (!binary.length) throw Error('base64');
        try {
          const text=utf8(binary);
          if (/[\x00-\x08\x0e-\x1f]/.test(text)) throw Error('binary');
          output.value=text;
          status(t('已解码为 UTF-8 文本','Decoded as UTF-8'));
        } catch {status(t('已解码为二进制文件，点击下载保存原始字节。','Decoded binary. Download to save the original bytes.'));}
      }
      if (!json) op('use').disabled=!output.value;
      op('copy-result').disabled=!output.value;
      op('save-result').disabled=!output.value&&!binary;
      get('.output-info').textContent=length(binary?.length??encoder.encode(output.value).length);
    } catch (error) {
      const large=['size','complex'].includes(error.message);
      const msg=large?t('内容过大或层级过深。','Content is too large or nested too deeply.'):
        !json?t('Base64 格式不正确，请检查字符和填充。','Invalid Base64. Check characters and padding.'):
        error.message==='string'?t('反转义需要带引号的 JSON 字符串。','Use a quoted JSON string.'):
        t('JSON 格式有误','Invalid JSON');
      const pos=error.message.match(/position (\d+)/)?.[1];
      if (pos) {
        const lines=input.value.slice(0,Number(pos)).split('\n');
        status(msg+t(' · 第 ',' · Line ')+lines.length+t(' 行，第 ',', column ')+(lines.at(-1).length+1)+t(' 列',''),true);
      } else status(msg,true);
    }
  }
  function edited() {
    job++;
    uploaded=mime=null;
    input.readOnly=false;
    clearTimeout(timer);
    if (input.value.length>64000) {
      clearOutput();
      get('.input-info').textContent='';
      timer=setTimeout(()=>run(),120);
    } else run();
  }
  async function load(file) {
    if (!file) return;
    const id=++job;
    if (file.size>(json?2000000:10000000)) return message(t('文件超过大小限制。','File is too large.'));
    try {
      const bytes=new Uint8Array(await file.arrayBuffer());
      if (id!==job) return;
      if (json) {
        input.value=utf8(bytes).replace(/^\uFEFF/,'');
        edited();
      } else {
        uploaded=bytes;
        mime=file.type||'application/octet-stream';
        input.readOnly=true;
        input.value=file.name+'\n'+length(bytes.length)+'\n\n'+t('清空后可重新输入文本。','Clear to enter text.');
        run();
      }
    } catch {if (id===job) message(t('无法读取文件。','Cannot read file.'));}
  }
  input.oninput=edited;
  input.onkeydown=e=>{
    if (e.key==='Enter' && (e.ctrlKey||e.metaKey)) {e.preventDefault();run();}
  };
  fileInput.onchange=()=>{load(fileInput.files[0]);fileInput.value='';};
  pane.ondragover=e=>e.preventDefault();
  pane.ondrop=e=>{e.preventDefault();load(e.dataTransfer.files[0]);};
  pane.onchange=e=>{
    if (e.target.type!=='checkbox') return;
    run();
  };
  pane.onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    if (button.dataset.pointer!==undefined) {
      e.preventDefault();
      return write(button.dataset.pointer);
    }
    const name=button.dataset.op;
    switch (name) {
      case 'clear':input.value='';edited();input.focus();return;
      case 'use':
        lastOp=lastOp==='encode'?'decode':'encode';
        input.value=output.value;edited();return;
      case 'copy-result':return write(output.value);
      case 'save-result':{
        const type=binary?'application/octet-stream':'text/plain;charset=utf-8';
        return save(new Blob([binary||output.value],{type}),label+(binary?output.value?'.txt':'.bin':json && lastOp!=='unescape'?'.json':'.txt'));
      }
      case 'file':return fileInput.click();
      case 'source':case 'tree':
        treeMode=name==='tree';
        display();
        return;
      default:return run(name);
    }
  };
  edited();
  return {hide(){job++;clearTimeout(timer);},show(){if (timer) run();}};
};
