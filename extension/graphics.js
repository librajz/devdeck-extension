'use strict';
globalThis.Graphic = (() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const short = new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
  const compact = n => n == null ? '—' : short.format(n).replace('K','k');
  function icon(key,size=18,fill=false) {
    return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" '+
      (fill === 'brand' ? 'fill="currentColor" stroke="none"':'stroke="currentColor" fill="'+(fill?'currentColor':'none')+'"')+
      '>'+symbols[key]+'</svg>';
  }
  const brands = {
    android:'<path d="M7 6 5 2m12 4 2-4" fill="none" stroke="#2bb643" stroke-width="1.5"/><path fill="#26b23c" d="M5 9a7 5 0 0 1 14 0zm0 1h14v7q0 2-2 2H7q-2 0-2-2z"/><path stroke="#26b23c" stroke-width="2.8" stroke-linecap="round" d="M2.5 11v5m19-5v5M9 18v4m6-4v4"/><g fill="white"><circle cx="9" cy="7" r=".9"/><circle cx="15" cy="7" r=".9"/></g>',
    ios:'<path fill="currentColor" d="M16.6.9c.25 2.5-1.8 5-4.4 5.2-.3-2.6 2-4.9 4.4-5.2ZM21 17.3c-.7 2-2.9 5.7-4.9 5.7-1.3 0-2-.85-3.9-.85-1.7 0-2.7.85-4 .85-1.9 0-5.1-5-5.4-9.3C2.4 9.2 5.5 6.3 8.4 6.3c1.6 0 2.8 1 3.9 1 1.3 0 2.8-1.2 4.6-1.1 1.5.1 3 1 4 2.4-3.6 2.5-3.2 6.9.1 8.7Z"/>',
    linux:'<path fill="#151923" d="M12 1C5 1 9 7 5 12c-3 5-2 9 1 9h12c3 0 4-4 1-9-4-5 0-11-7-11Z"/><ellipse cx="12" cy="15" rx="5.4" ry="6.5" fill="white"/><ellipse cx="10.4" cy="6.6" rx="1.3" ry="1.9" fill="#fff"/><ellipse cx="13.8" cy="6.6" rx="1.4" ry="1.9" fill="#fff"/><path d="M10.5 6v1m3-1v1" stroke="#111"/><path d="m9 9 3-2 3 2-3 2zM2 21l4-4 4 5-2 1zm20 0-4-4-4 5 2 1z" fill="#ffbc18"/>',
    microsoft:'<path fill="#f35325" d="M1 1h10.5v10.5H1z"/><path fill="#81bc06" d="M12.5 1H23v10.5H12.5z"/><path fill="#05a6f0" d="M1 12.5h10.5V23H1z"/><path fill="#ffba08" d="M12.5 12.5H23V23H12.5z"/>',
    vercel:'<path fill="currentColor" d="M12 2 24 22H0z"/>',
    facebook:'<g stroke="#139ff0" stroke-width="1.4" fill="none">'+[0,60,120].map(a=>'<ellipse cx="12" cy="12" rx="11" ry="4.4" transform="rotate('+a+' 12 12)"/>').join('')+'</g><circle cx="12" cy="12" r="2.1" fill="#139ff0"/>',
    tensorflow:'<path fill="#ff8000" d="M1 6 12 0l11 6v5l-9-5v4l5 3v5l-5-3v9l-4-3V6L1 11z"/>',
    mui:'<path fill="#1687ff" d="M1 3l8 4 8-4v9l-4 2v2l4 2 3-2v-5l4-2v9l-7 4-8-4v-6l4-2V9l-4 2-4-2v8l-4-2zm19 2 4-2v4l-4 2z"/>',
    langchain:'<rect width="24" height="22" y="1" rx="5" fill="#224650"/><path fill="white" d="M4 7c4-6 8-2 10 3l6 6-8-4-3-4-2 1 2 2 2 4-5-3-2-3-2-1zM8 16h2v2H8z"/>'
  };
  const brand = (id,size) => '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24">'+brands[id]+'</svg>';
  function platform(id,size=18) {
    if (Object.hasOwn(brands,id)) return brand(id,size);
    return icon(({ai:'sparkle',web:'globe',tools:'wrench',all:'layout-grid'})[id] || 'folder',size);
  }
  function avatar(fullName) {
    const owner = fullName.split('/')[0];
    const id = owner.toLowerCase();
    let mark;
    if (id==='deepseek-ai' || id==='openai') mark=icon(id==='openai'?'openai':'deepseek',22,'brand');
    else if (id==='langchain-ai') mark=brand('langchain',22);
    else if (['microsoft','vercel','tensorflow','mui'].includes(id) || fullName.toLowerCase()==='facebook/react') mark=brand(id,22);
    else {
      const color = ['#5266da','#5375ca','#278f97','#d15982','#894abe','#cd673b'][id.charCodeAt(0)%6];
      const url = 'https://avatars.githubusercontent.com/'+encodeURIComponent(owner)+'?size=64';
      const fallback = '<b style="background:'+color+'">'+esc(owner[0].toUpperCase())+'</b>';
      mark = fallback+(location.protocol === 'chrome-extension:' ?
        '<img src="'+url+'" alt="" width="22" height="22" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : '');
    }
    return '<span class="avatar" aria-hidden="true">'+mark+'</span>';
  }
  let next=0;
  function plotData(values,large) {
    const points = values.filter(Number.isFinite);
    if (points.length<2) return null;
    const width=large?102:64;
    const height=large?38:18;
    const min=Math.min(...points), range=Math.max(...points)-min;
    const dx=(width-4)/(points.length-1);
    const coords = points.map((v,i)=>[2+i*dx,range ? height-3-(height-6)*(v-min)/range : height/2]);
    return {width,height,coords,dx};
  }
  function spark(values,color,large=false) {
    const chart=plotData(values,large);
    if (!chart) return '';
    const {width,height,coords,dx}=chart;
    let path='M'+coords[0].join(' ');
    for (let i=1;i<coords.length;i++) {
      const [x,y]=coords[i], last=coords[i-1][1], mid=x-dx/2;
      path+=' C'+[mid,last,mid,y,x,y].join(' ');
    }
    const id = 'fade'+next++;
    return '<svg class="spark" viewBox="0 0 '+width+' '+height+'" aria-hidden="true" style="color:'+color+'">'+
      '<defs><linearGradient id="'+id+'" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".23"/><stop offset="1" stop-color="currentColor" stop-opacity=".015"/></linearGradient></defs>'+
      '<path d="'+path+' V'+height+' H2Z" fill="url(#'+id+')"/><path d="'+path+'" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="'+(large?1.9:1.6)+'"/>'+
      (large?'<circle cx="'+(width-2)+'" cy="'+coords.at(-1)[1]+'" r="2" fill="currentColor"/>':'')+'</svg>';
  }
  return {esc,icon,compact,platform,avatar,spark,plotData};
})();
