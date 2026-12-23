'use strict';

globalThis.GPTimePanel=({pane,get,t,message,write,save,picker,copy,action})=>{
  const {icon,esc}=Graphic;
  const {localZone,convert,stampToNanos,dateToNanos,stamp,zoned,timeValues}=GPTools;
  const units=[['s',t('秒','Seconds')+' (s)'],['ms',t('毫秒','Millis')+' (ms)'],['us',t('微秒','Micros')+' (μs)'],['ns',t('纳秒','Nanos')+' (ns)']];
  const auto=[['auto',t('自动识别','Auto')],...units];
  const zone=t('时区','Time zone'),unit=t('单位','Unit'),go=t('转换','Convert');
  const state={stampUnit:'auto',dateUnit:'s',stampZone:localZone,dateZone:localZone,
    batchZone:localZone,batchUnit:'s',direction:'stamp'};
  const select=(name,title,options)=>picker(name,title,options,state[name]);
  const now=action('now',t('填入当前','Use now'));
  const toDate=t('时间戳转日期时间','Timestamp to date'),toStamp=t('日期时间转时间戳','Date to timestamp');
  const output=(id,units='')=>'<div class="result-field"><label>'+t('转换结果','Result')+
    '<input id="'+id+'" readonly></label>'+units+action('copy-'+id,copy)+'</div>';
  const clockCopy=action('copy-clock',copy);
  pane.innerHTML='<div class="clock-line"><div><small>'+t('当前时间戳','Current timestamp')+'</small>'+
    '<div><strong></strong><span class="unit-tag"></span></div></div><div class="tool-line">'+
    action('switch-unit',icon('refresh-cw',14)+t('切换单位','Switch unit'))+clockCopy+action('pause','','soft clock-pause')+'</div></div>'+
    '<div class="tool-switch">'+action('single',t('单个转换','Single'),'')+action('batch',t('批量转换','Batch'),'')+'</div>'+
    '<div class="single-time"><section><h3>'+icon('clock-3',17)+toDate+'</h3>'+
    '<div class="time-row"><label>'+t('时间戳','Timestamp')+'<input class="tool-input" id="timestamp" maxlength="40" autocomplete="off"></label>'+
    select('stampUnit',unit,auto)+select('stampZone',zone)+now+action('forward',go,'primary')+'</div>'+output('date-result')+
    '<span class="field-error" role="status"></span></section>'+
    '<section><h3>'+icon('rotate-ccw',17)+toStamp+'</h3><div class="time-row reverse"><label>'+t('日期时间','Date and time')+
    '<input id="datetime" maxlength="50" autocomplete="off" placeholder="YYYY-MM-DD HH:mm:ss"></label>'+
    select('dateZone',zone)+action('reverse',go,'primary')+'</div>'+output('stamp-result',select('dateUnit',unit,units))+
    '<span class="field-error" role="status"></span></section>'+
    '<details class="more-time"><summary>'+t('更多时间格式','More formats')+'</summary><div class="tool-output"></div></details></div>'+
    '<div class="batch-time" hidden><div class="batch-options">'+select('direction',t('转换方向','Direction'),[['stamp',toDate],['date',toStamp]])+
    select('batchUnit',unit,units)+select('batchZone',zone)+'</div><div class="batch-fields"><label>'+t('输入内容，每行一条','One input per line')+
    '<textarea id="batch-input" rows="8" maxlength="80000" spellcheck="false"></textarea></label><label>'+t('转换结果','Result')+
    '<textarea id="batch-result" rows="8" readonly></textarea></label></div><div class="tool-line">'+action('run-batch',t('批量转换','Convert all'),'primary')+
    action('sample',t('填入示例','Example'))+action('clear',t('清空','Clear'),'link')+'<span class="batch-summary"></span>'+
    action('copy-batch',copy)+action('export',t('导出 TXT','Save TXT'))+'</div></div>';
  const timestamp=get('#timestamp'),date=get('#datetime'),batch=get('#batch-input'),result=get('#batch-result');
  const errors={
    stamp:t('请输入有效的时间戳，并检查单位。','Check the timestamp and unit.'),
    date:t('请输入有效日期，例如 2026-12-23 14:30:00。','Enter a valid date such as 2026-12-23 14:30:00.'),
    gap:t('此时区因夏令时跳过了这段时间。','This time was skipped by a clock change.'),
    overlap:t('此时间出现两次，请在末尾指定偏移量，例如 -04:00。','This time occurs twice. Include an offset such as -04:00.')
  };
  let paused=false,ms=false,instant=Date.now(),timer;
  function tick() {
    if (!paused) instant=Date.now();
    get('.clock-line strong').textContent=String(ms?instant:Math.floor(instant/1000));
  }
  function start() {
    clearInterval(timer);
    tick();
    if (!paused) timer=setInterval(tick,ms?48:250);
    get('.clock-line .unit-tag').textContent=ms?t('毫秒','ms'):t('秒','s');
    const b=get('[data-op=pause]');
    b.textContent=paused?t('继续','Resume'):t('暂停','Pause');
    b.setAttribute('aria-pressed',String(paused));
  }
  function more(ns) {
    const rows=get('.tool-output');
    if (ns===null) {rows.replaceChildren();return;}
    const v=timeValues(Number(stamp(ns,'ms')));
    rows.innerHTML=[[t('本地时间','Local'),v.local],[t('北京时间','Beijing'),v.beijing],['ISO 8601 · UTC',v.iso],
      [t('秒','Seconds'),v.seconds],[t('毫秒','Milliseconds'),v.millis]].map(([label,value])=>
      '<div><span>'+label+'</span><code>'+esc(value)+'</code>'+action('copy',copy,'tool small-copy')+'</div>').join('');
  }
  function run(forward) {
    const input=forward?timestamp:date;
    const out=get(forward?'#date-result':'#stamp-result');
    const err=input.closest('section').querySelector('.field-error');
    let ns=null;
    out.value=err.textContent='';
    try {
      if (forward) {
        ns=stampToNanos(input.value,state.stampUnit);
        if (ns===null) throw Error('stamp');
        out.value=zoned(ns,state.stampZone);
      } else {
        ns=dateToNanos(input.value,state.dateZone);
        out.value=stamp(ns,state.dateUnit);
      }
    } catch (e) {err.textContent=errors[e.message]||errors.date;}
    get('[data-op=copy-'+out.id+']').disabled=!out.value;
    more(ns);
  }
  function fill() {
    timestamp.value=stamp(BigInt(Date.now())*1000000n,state.stampUnit==='auto'?'s':state.stampUnit);
    run(true);
  }
  function mode(batchMode) {
    get('.single-time').hidden=batchMode;
    get('.batch-time').hidden=!batchMode;
    get('[data-op=single]').setAttribute('aria-pressed',String(!batchMode));
    get('[data-op=batch]').setAttribute('aria-pressed',String(batchMode));
    GPPicker.mount(pane);
  }
  function resetBatch() {
    get('[data-op=copy-batch]').disabled=get('[data-op=export]').disabled=true;
    get('.batch-summary').textContent=result.value='';
    batch.placeholder=state.direction==='stamp'?t('每行一个时间戳，最多 1000 行','Up to 1000 timestamps'):t('每行一个日期时间，最多 1000 行','Up to 1000 dates');
  }
  function runBatch() {
    resetBatch();
    const lines=batch.value.replace(/\n+$/,'').split('\n');
    if (!batch.value.trim() || lines.length>1000) return message(t('请填写 1 到 1000 行。','Enter 1 to 1000 lines.'));
    let failed=0;
    result.value=lines.map((line,i)=>{
      try {return convert(line,state.direction,state.batchUnit,state.batchZone);}
      catch (e) {failed++;return '#'+(i+1)+' · '+(errors[e.message]||errors.date);}
    }).join('\n');
    get('.batch-summary').textContent=(lines.length-failed)+' / '+lines.length+t(' 成功',' converted');
    get('[data-op=copy-batch]').disabled=get('[data-op=export]').disabled=false;
  }
  pane.addEventListener('pick',e=>{
    const {name,value}=e.detail;
    state[name]=value;
    message();
    if (name.startsWith('stamp')) run(true);
    else if (name.startsWith('date')) run(false);
    else resetBatch();
  });
  pane.oninput=e=>{
    message();
    if (e.target===timestamp || e.target===date) run(e.target===timestamp);
    if (e.target===batch) resetBatch();
  };
  pane.onclick=e=>{
    const btn=e.target.closest('[data-op]');
    if (!btn) return;
    message();
    switch (btn.dataset.op) {
      case 'single':case 'batch':return mode(btn.dataset.op==='batch');
      case 'pause':paused=!paused;return start();
      case 'switch-unit':ms=!ms;return start();
      case 'copy-clock':return write(get('.clock-line strong').textContent);
      case 'copy':return write(btn.previousElementSibling.textContent);
      case 'copy-date-result':return write(get('#date-result').value);
      case 'copy-stamp-result':return write(get('#stamp-result').value);
      case 'now':return fill();
      case 'forward':return run(true);
      case 'reverse':return run(false);
      case 'run-batch':return runBatch();
      case 'clear':batch.value='';return resetBatch();
      case 'copy-batch':return write(result.value);
      case 'export':return save(new Blob([result.value],{type:'text/plain;charset=utf-8'}),'Time.txt');
      case 'sample':
        batch.value=[0,Date.now(),Date.now()+86400000].map(n=>{
          const ns=BigInt(n)*1000000n;
          return state.direction==='stamp'?stamp(ns,state.batchUnit):zoned(ns,state.batchZone);
        }).join('\n');
        return runBatch();
    }
  };
  mode(false);
  resetBatch();
  date.value=zoned(BigInt(Math.floor(Date.now()/1000))*1000000000n,state.dateZone);
  run(false);
  fill();
  return {show:start,hide:()=>clearInterval(timer)};
};
