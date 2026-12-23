'use strict';

globalThis.GPTools=(()=>{
  const ipOrigin='https://ipwho.is/';
  function address(text) {
    const value=text.trim();
    if (!value) return {kind:'self',ip:''};
    if (value.includes(':')) {
      if (!/^[\da-f:.]+$/i.test(value)) return null;
      let ip;
      try { ip=new URL('http://['+value+']/').hostname.slice(1,-1); }
      catch {return null;}
      const mapped=ip.match(/^::ffff:([\da-f]+):([\da-f]+)$/);
      if (mapped) {
        const v4=mapped.slice(1).flatMap(part=>[parseInt(part,16)>>8,parseInt(part,16)&255]).join('.');
        return {ip,version:6,kind:address(v4).kind};
      }
      const first=parseInt(ip.split(':')[0]||'0',16);
      const kind=ip==='::1'?'loopback':(first&0xfe00)===0xfc00?'private':
        (first&0xffc0)===0xfe80?'link':(first&0xe000)!==0x2000 || /^2001:db8:/.test(ip)?'special':'public';
      return {ip,version:6,kind};
    }
    if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) return null;
    const parts=value.split('.').map(Number);
    if (parts.some(n=>n>255)) return null;
    const [a,b,c]=parts;
    const kind=a===127?'loopback':a===169 && b===254?'link':
      a===10 || (a===172 && b>=16 && b<=31) || (a===192 && b===168)?'private':
      !a || a>=224 || (a===100 && b>=64 && b<128) || (a===192 && b===0 && [0,2].includes(c)) ||
      (a===198 && (b===18 || b===19 || (b===51 && c===100))) || (a===203 && b===0 && c===113)?'special':'public';
    return {ip:value,version:4,kind};
  }
  function location(data,language) {
    let country=data.country;
    if (language==='zh-CN' && /^[a-z]{2}$/i.test(data.country_code) && !/\p{Script=Han}/u.test(country||'')) {
      country=new Intl.DisplayNames('zh-CN',{type:'region',fallback:'none'}).of(data.country_code.toUpperCase()) || country;
    }
    const names=[country,data.region,data.city].filter(x=>typeof x==='string' && x.trim());
    return [...new Set(names)].join(' · ');
  }
  async function lookup(text,request,signal,language='zh-CN') {
    const target=address(text);
    if (target?.kind!=='public') throw Error('invalid');
    if (signal.aborted) throw Error('cancelled');
    const res=await request(ipOrigin+target.ip+'?lang='+(language==='en'?'en':'zh-CN'),
      {signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer'});
    if (!res.ok) throw Error('network');
    const data=await res.json();
    const found=typeof data?.ip==='string' && address(data.ip);
    if (!data?.success || found?.kind!=='public' || target.ip!==found.ip) throw Error('invalid-response');
    const zone=[data.timezone?.id,data.timezone?.utc && 'UTC'+data.timezone.utc].filter(Boolean).join(' · ');
    return {ip:found.ip,version:found.version,location:location(data,language),
      isp:data.connection?.isp,org:data.connection?.org,asn:data.connection?.asn?'AS'+data.connection.asn:'',
      zone,postal:data.postal,coordinates:[data.latitude,data.longitude].every(Number.isFinite)?[data.latitude,data.longitude].join(', '):''};
  }
  const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zones=[...new Set([localZone,'Asia/Shanghai','UTC','Asia/Hong_Kong','Asia/Tokyo','Europe/London',
    'America/New_York','America/Los_Angeles',...Intl.supportedValuesOf('timeZone')])];
  const offsets=new Map();
  const digits={s:9,ms:6,us:3,ns:0};
  const floor=(n,d)=>n/d-(n%d<0n?1n:0n);
  function stampToNanos(input,unit='auto') {
    const match=input.trim().match(/^(-?)(\d{1,21})(?:\.(\d{1,9}))?$/);
    if (!match) return null;
    const [,sign,whole,frac='']=match;
    const count=whole.length;
    if (unit==='auto' && count>19) return null;
    if (unit==='auto') unit=count<=10?'s':count<=13?'ms':count<=16?'us':'ns';
    if (!Object.hasOwn(digits,unit) || frac.length>(unit==='s'?9:0)) return null;
    const ns=BigInt(sign+whole+frac.padEnd(digits[unit],'0'));
    return ns>=-62167219200000000000n && ns<253402300800000000000n?ns:null;
  }
  function stamp(ns,unit) {
    return String(floor(ns,10n**BigInt(digits[unit])));
  }
  // Read the offset at the instant, including historical second-level offsets.
  function offsetAt(ms,zone) {
    if (zone==='UTC') return 0;
    if (!offsets.has(zone)) {
      if (offsets.size>=16) offsets.delete(offsets.keys().next().value);
      offsets.set(zone,new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'}));
    }
    const tag=offsets.get(zone).formatToParts(ms).find(p=>p.type==='timeZoneName').value;
    if (tag==='GMT') return 0;
    const [hour,min,sec=0]=tag.slice(4).split(':').map(Number);
    return (tag[3]==='-'?-1:1)*(hour*3600+min*60+sec)*1000;
  }
  function zoned(ns,zone,precision=0) {
    const ms=Number(floor(ns,1000000n));
    const wall=new Date(ms+offsetAt(ms,zone)).toISOString().split('.')[0].replace('T',' ');
    const frac=String(ns-floor(ns,1000000000n)*1000000000n).padStart(9,'0');
    const length=Math.max(precision,frac.replace(/0+$/,'').length);
    return wall+(length?'.'+frac.slice(0,length):'');
  }
  function dateToNanos(input,zone=localZone) {
    const match=input.trim().match(/^(\d{4})[-/](\d\d?)[-/](\d\d?)(?:[T ](\d\d?):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?(Z|[+-]\d\d:?\d\d)?)?$/i);
    if (!match) throw Error('date');
    const [,year,month,day,hour='0',minute='0',second='0',frac='',explicit='']=match;
    const d=new Date(0);
    const fields=[+year,+month-1,+day,+hour,+minute,+second];
    d.setUTCFullYear(...fields.slice(0,3));
    d.setUTCHours(...fields.slice(3));
    if (['FullYear','Month','Date','Hours','Minutes','Seconds'].some((f,i)=>d['getUTC'+f]()!==fields[i])) throw Error('date');
    let ms=d.getTime();
    if (explicit && explicit.toUpperCase()!=='Z') {
      const h=Number(explicit.slice(1,3)),m=Number(explicit.slice(-2));
      if (h>23 || m>59) throw Error('date');
      ms-=(explicit[0]==='+'?1:-1)*(h*60+m)*60000;
    } else if (!explicit) {
      // An offset change can give a wall time zero or two valid UTC instants.
      const options=new Set([-36,0,36].map(h=>offsetAt(ms+h*3600000,zone)));
      const valid=[...options].filter(offset=>offsetAt(ms-offset,zone)===offset);
      if (!valid.length) throw Error('gap');
      if (valid.length>1) throw Error('overlap');
      ms-=valid[0];
    }
    return BigInt(ms)*1000000n+BigInt(frac.padEnd(9,'0'));
  }
  function convert(input,direction,unit,zone) {
    if (direction==='date') return stamp(dateToNanos(input,zone),unit);
    const ns=stampToNanos(input,unit);
    if (ns===null) throw Error('stamp');
    return zoned(ns,zone);
  }
  function parseTime(input,unit='auto') {
    try {
      const ns=stampToNanos(input,unit)??dateToNanos(input);
      return Number(floor(ns,1000000n));
    } catch {return null;}
  }
  function timeValues(ms) {
    const ns=BigInt(ms)*1000000n;
    return {seconds:stamp(ns,'s'),millis:String(ms),local:zoned(ns,localZone,3),
      beijing:zoned(ns,'Asia/Shanghai',3),iso:new Date(ms).toISOString()};
  }
  function payload(type,data) {
    const v=key=>(data[key]||'').trim();
    const safe=s=>s.replace(/([\\;,])/g,'\\$1').replace(/\r\n?|\n/g,'\\n');
    const phone=v('phone'),email=v('email');
    if (type==='url') {
      if (!v('url')) return '';
      const link=/^https?:\/\//i.test(v('url'))?v('url'):'https://'+v('url');
      let u;
      try {u=new URL(link);} catch {throw Error('url');}
      if (u.username || u.password || !u.hostname || /\s/.test(link) || /^(?!https?:)[a-z]+:/i.test(v('url')) && !/^[\w.-]+:\d+/.test(v('url'))) throw Error('url');
      return link;
    }
    if (type==='wifi') {
      if (!v('ssid')) return '';
      const quote=s=>s.replace(/([\\;,":])/g,'\\$1');
      const security=data.security||'WPA';
      if (security!=='nopass' && !data.pass) throw Error('pass');
      return 'WIFI:T:'+security+';S:'+quote(data.ssid)+';'+(security==='nopass'?'':'P:'+quote(data.pass)+';')+
        (data.hidden?'H:true;':'')+';';
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error('email');
    if (phone && !/^\+?[\d ()-]+$/.test(phone)) throw Error('phone');
    if (type==='phone') return phone?'tel:'+phone.replace(/[ ()-]/g,''):'';
    if (type==='sms') return phone?'sms:'+phone.replace(/[ ()-]/g,'')+'?body='+encodeURIComponent(data.body||''):'';
    if (type==='email') return email?'mailto:'+email+'?subject='+encodeURIComponent(v('subject'))+'&body='+encodeURIComponent(data.body||''):'';
    if (type==='card') {
      if (!v('name')) return '';
      const fields=[['ORG',v('org')],['TITLE',v('title')],['TEL;TYPE=CELL',phone],['EMAIL',email],['URL',payload('url',data)]];
      return ['BEGIN:VCARD','VERSION:3.0','N:'+safe(v('name'))+';;;;','FN:'+safe(v('name')),
        ...fields.filter(([,s])=>s).map(([key,s])=>key+':'+safe(s)),'END:VCARD'].join('\r\n');
    }
    return data.text||'';
  }
  function luminance(color) {
    if (!/^#[\da-f]{6}$/i.test(color)) throw Error('color');
    const channels=color.slice(1).match(/../g).map(h=>{
      const n=parseInt(h,16)/255;
      return n<=0.04045?n/12.92:((n+0.055)/1.055)**2.4;
    });
    return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
  }
  function design(text,{ink='#101928',paper='#ffffff',accent=ink,shape='square',level='M',size=640,margin=4,logo=null}={}) {
    if (text.length>7089) throw Error('length');
    if ((luminance(paper)+0.05)/(Math.max(luminance(ink),luminance(accent))+0.05)<4.5) throw Error('contrast');
    const modules=GPQR.create(text,logo?'H':level);
    const cells=modules.size+2*Number(margin);
    const step=Math.floor(size/cells);
    if (step<2) throw Error('size');
    const origin=Math.floor((size-modules.size*step)/2);
    const start=n=>origin+n*step;
    const rects=[],eyes=[];
    const radius=step*({round:0.25,dot:0.5,bar:0.44}[shape]||0);
    const finder=(x,y)=>y<7 && (x<7 || x>=modules.size-7) || y>=modules.size-7 && x<7;
    for (let y=0;y<modules.size;y++) for (let x=0;x<modules.size;x++) {
      if (!modules.get(y,x)) continue;
      const left=start(x),eye=finder(x,y);
      if (eye || !radius || shape==='bar') {
        while (x+1<modules.size && modules.get(y,x+1) && finder(x+1,y)===eye) x++;
      }
      (eye?eyes:rects).push([left,start(y),start(x+1)-left,step]);
    }
    return {ink,paper,accent,logo,size:Number(size),rects,eyes,radius,version:(modules.size-17)/4,side:modules.size};
  }
  function logoBox(code) {
    const side=Math.round(code.size*0.16);
    const start=Math.round((code.size-side)/2);
    const pad=Math.ceil(code.size*0.015);
    return [[start,start,side,side],[start+pad,start+pad,side-2*pad,side-2*pad]];
  }
  function paintCode(canvas,text,options) {
    const code=design(text,options);
    canvas.width=canvas.height=code.size;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=code.paper;
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle=code.ink;
    for (const rect of code.rects) {
      if (!code.radius) ctx.fillRect(...rect);
      else {ctx.beginPath();ctx.roundRect(...rect,code.radius);ctx.fill();}
    }
    ctx.fillStyle=code.accent;
    for (const rect of code.eyes) ctx.fillRect(...rect);
    if (code.logo) {
      const [bg,img]=logoBox(code);
      ctx.fillStyle=code.paper;
      ctx.fillRect(...bg);
      ctx.drawImage(code.logo,...img);
    }
    return code;
  }
  function svg(code) {
    const {size,ink,paper,accent,rects,eyes,radius,logo}=code;
    const paths=(blocks,color)=>'<path fill="'+color+'" d="'+blocks.map(([x,y,w,h])=>
      'M'+x+' '+y+'h'+w+'v'+h+'h-'+w+'z').join('')+'"/>';
    const body=radius?'<g fill="'+ink+'">'+rects.map(([x,y,w,h])=>
      '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+radius+'"/>').join('')+'</g>':paths(rects,ink);
    let mark='';
    if (logo) {
      const pos=([x,y,w,h])=>'x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"';
      const [bg,img]=logoBox(code);
      mark='<rect '+pos(bg)+' fill="'+paper+'"/><image '+pos(img)+' href="'+logo.toDataURL('image/png')+'"/>';
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="'+size+'" height="'+size+'" viewBox="0 0 '+size+' '+size+'">'+
      '<rect width="100%" height="100%" fill="'+paper+'"/>'+body+paths(eyes,accent)+mark+'</svg>';
  }
  async function loadImage(file) {
    if (!file || !/^image\/(png|jpeg|webp)$/i.test(file.type) || file.size>10*1024*1024) throw Error('file');
    return createImageBitmap(file);
  }
  async function logoImage(file) {
    const bitmap=await loadImage(file);
    try {
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=240;
      const scale=240/Math.max(bitmap.width,bitmap.height);
      const w=bitmap.width*scale,h=bitmap.height*scale;
      canvas.getContext('2d').drawImage(bitmap,(240-w)/2,(240-h)/2,w,h);
      return canvas;
    } finally {bitmap.close();}
  }
  async function readCode(file) {
    const bitmap=await loadImage(file);
    try {
      const scale=Math.min(2,1400/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.round(bitmap.width*scale);
      canvas.height=Math.round(bitmap.height*scale);
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingEnabled=false;
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const text=GPQR.read(ctx.getImageData(0,0,canvas.width,canvas.height));
      if (!text) throw Error('decode');
      return text;
    } finally {bitmap.close();}
  }
  return {address,location,lookup,zones,localZone,convert,stampToNanos,dateToNanos,zoned,stamp,parseTime,timeValues,payload,paintCode,svg,logoImage,readCode};
})();
