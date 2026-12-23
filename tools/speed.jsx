import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';

const fmt=n=>Number.isFinite(n)?n.toFixed(1):'—';
const unit=key=>['up','down'].includes(key)?'Mbps':'ms';
const series=['down','up','latency','jitter'];
const point=(ratio,radius)=>{
  const theta=(145+250*ratio)*Math.PI/180;
  return [140+radius*Math.cos(theta),126+radius*Math.sin(theta)];
};
const arc='M'+point(0,99).join(' ')+' A99 99 0 1 1 '+point(1,99).join(' ');

function Meter({metric,value,label}) {
  const scale=unit(metric)==='ms'?100:200;
  const max=value>scale?scale*2**Math.ceil(Math.log2(value/scale)):scale;
  const fraction=value==null?0:Math.min(1,value/max);
  const description=label+' '+fmt(value)+' '+unit(metric);
  return <div className={'speed-gauge '+metric}>
    <svg viewBox="0 0 280 205" role="img" aria-label={description}>
      <defs>
        <linearGradient id="speed-gradient" x1="0" x2="1" y1="1" y2="0">
          <stop stopColor="#21bbad"/><stop offset=".52" stopColor="#238afa"/><stop offset="1" stopColor="#7758ef"/>
        </linearGradient>
      </defs>
      <g fill="none" strokeWidth="13" strokeLinecap="round">
        <path d={arc} stroke="var(--line)"/>
        <path d={arc} pathLength="100" className="meter-fill" stroke="url(#speed-gradient)"
          strokeDasharray="100" strokeDashoffset={100-fraction*100} opacity={fraction>0?1:0}/>
      </g>
      {Array.from({length:41},(_,i)=>{
        const [x1,y1]=point(i/40,85),[x2,y2]=point(i/40,i%10?81:76);
        return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={i%10?'var(--border)':'var(--hint)'} strokeWidth={i%10?1:2}/>;
      })}
      <g textAnchor="middle" fill="var(--muted)" fontSize="11">
        <text x="43" y="198">0</text><text x="237" y="198">{max}</text>
        <text x="140" y="91" fontSize="13">{label}</text>
        <text x="140" y="136" className="meter-number" fill="var(--ink)" fontSize={value>=1000?32:39}>{fmt(value)}</text>
        <text x="140" y="158" fontSize="13">{unit(metric)}</text>
      </g>
    </svg>
  </div>;
}

function Metrics({labels,result,onSelect,active}) {
  const marks={down:'M12 4v16m-6-6 6 6 6-6',up:'M12 20V4m-6 6 6-6 6 6',
    latency:'M2 12h5l3-8 4 16 3-8h5',jitter:'M3 10h2v5H3zM11 4h2v15h-2zM19 8h2v8h-2z'};
  return <div className="speed-metrics">
    {series.map(key=><button type="button" key={key} data-stat={key} onClick={()=>onSelect(key)}
      aria-pressed={active===key} disabled={!Number.isFinite(result[key])}>
      <span><svg width="17" height="17" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"><path d={marks[key]}/></svg>{labels[key]}</span>
      <span><b data-metric={key}>{fmt(result[key])}</b> {unit(key)}</span>
    </button>)}
  </div>;
}

function LatencyChart({times,t}) {
  const [focus,setFocus]=React.useState(null);
  const chart=React.useRef(null);
  const [width,setWidth]=React.useState(680);
  React.useLayoutEffect(()=>{
    if (typeof ResizeObserver==='undefined') return;
    const observer=new ResizeObserver(([entry])=>{
      const measured=Math.round(entry.contentRect.width);
      if (measured) setWidth(Math.min(680,Math.max(240,measured)));
    });
    observer.observe(chart.current);
    return ()=>observer.disconnect();
  },[]);
  const end=width-18;
  const max=Math.max(10,Math.ceil(Math.max(0,...times)*1.2/10)*10);
  const points=times.map((n,i)=>[46+(end-46)*i/Math.max(1,times.length-1),104-90*n/max]);
  const line=points.map(([x,y])=>x+' '+y).join(' L');
  const active=focus!==null && focus<times.length;
  return <div className="speed-plot">
    <div className="chart-title"><b>{t('延迟曲线','Latency')}</b><small>
      {active?'#'+(focus+1)+' · '+fmt(times[focus])+' ms':times.length?
        t('最低 ','Min ')+fmt(Math.min(...times))+' ms · '+t('最高 ','Max ')+fmt(Math.max(...times))+' ms':
        t('测速开始后显示采样结果','Run a test to see samples')}</small></div>
    <svg ref={chart} viewBox={'0 0 '+width+' 130'} aria-label={t('每次请求耗时，单位毫秒','Request duration in milliseconds')}>
      <defs><linearGradient id="latency-fill" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#1677ff" stopOpacity=".22"/><stop offset="1" stopColor="#1677ff" stopOpacity=".01"/>
      </linearGradient></defs>
      {[0,.5,1].map(k=><g key={k}>
        <text x="36" y={108-k*90} fontSize="11" textAnchor="end" fill="var(--muted)">{max*k}</text>
        <line x1="46" x2={end} y1={104-k*90} y2={104-k*90} stroke="var(--line)" strokeDasharray="4 4"/>
      </g>)}
      {points.length>1 && <>
        <path d={'M'+line+' L'+end+' 104 H46Z'} fill="url(#latency-fill)"/>
        <path d={'M'+line} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round"/>
      </>}
      {points.map(([x,y],i)=>{
        const label='#'+(i+1)+' · '+fmt(times[i])+' ms';
        return <g key={i} className="lag-dot" tabIndex="0" role="img" aria-label={label}
          onMouseEnter={()=>setFocus(i)} onMouseLeave={()=>setFocus(null)} onFocus={()=>setFocus(i)} onBlur={()=>setFocus(null)}>
          <title>{label}</title>
          <circle cx={x} cy={y} r="14" fill="transparent"/>
          <circle cx={x} cy={y} r={focus===i?6:3.5} stroke="var(--accent)" fill="var(--paper)" strokeWidth="2.5"/>
          <text x={x} y="123" fontSize="11" fill="var(--muted)" textAnchor="middle">{i+1}</text>
        </g>;
      })}
    </svg>
  </div>;
}

function History({history,labels,t}) {
  return <div className="speed-history" hidden={!history.length}>
    <h3>{t('本次窗口记录','Recent results')}</h3>
    <div><table><thead><tr><th>{t('时间','Time')}</th>{series.map(k=><th key={k}>{labels[k]} · {unit(k)}</th>)}</tr></thead>
      <tbody>{history.map((r,i)=><tr key={i}><td>{r.time}</td>{series.map(k=><td key={k}>{fmt(r[k])}</td>)}</tr>)}</tbody>
    </table></div>
  </div>;
}

function Speed({t,mode,result,history,busy,status,usage}) {
  const [selected,choose]=React.useState(null);
  const {phase,times}=result;
  const labels={down:t('下载速度','Download'),up:t('上传速度','Upload'),latency:t('网络延迟','Latency'),jitter:t('抖动','Jitter')};
  const metric=Number.isFinite(result[selected])?selected:phase==='up'?'up':phase==='down'?'down':
    phase==='ping'||mode==='latency'?'latency':'down';
  const modes=[['quick',t('快速测速','Quick')],['full',t('完整测速','Full')],['latency',t('仅测延迟','Latency only')]];
  return <>
    <div className="speed-options"><div className="tool-switch">
      {modes.map(([id,name])=><button type="button" key={id} data-op={id} aria-pressed={mode===id} disabled={busy}>{name}</button>)}
    </div><small>Cloudflare · HTTPS</small></div>
    <div className="speed-summary">
      <div className="speed-instrument">
        <Meter metric={metric} label={labels[metric]} value={result[metric]}/>
        <button type="button" data-op="start" className={'primary'+(busy?' destructive':'')}>
          {busy?t('停止测速','Stop'):history.length?t('重新测速','Test again'):t('开始测速','Start test')}</button>
      </div>
      <div className="speed-side">
        <Metrics result={result} labels={labels} onSelect={choose} active={metric}/>
        <div className="speed-meta"><b className="speed-status" role="status">{status}</b><small>{usage}</small></div>
        <progress max={result.total} value={result.step} aria-label={t('测速进度','Test progress')}/>
      </div>
    </div>
    <LatencyChart times={times} t={t}/>
    <History history={history} labels={labels} t={t}/>
    <p>{t('仅上传临时生成的数据','Uploads use generated data only')}</p>
  </>;
}
globalThis.GPSpeedView=host=>{
  const root=createRoot(host);
  return {render:props=>flushSync(()=>root.render(<Speed key={props.runId} {...props}/>)),dispose:()=>root.unmount()};
};
