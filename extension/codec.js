'use strict';

globalThis.GPCodec=(()=>{
  // Preserve the original number tokens, duplicate fields and escape sequences.
  function parse(text) {
    if (text.length>2000000) throw Error('size');
    JSON.parse(text);
    const tokens=text.match(/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^\s,:\[\]{}"]+/g);
    let i=0,count=0,duplicates=0;
    function node(depth) {
      if (depth>100 || ++count>60000) throw Error('complex');
      const token=tokens[i++];
      if (token!=='[' && token!=='{') return {token};
      const array=token==='[',end=array?']':'}',entries=[],keys=new Set();
      while (tokens[i]!==end) {
        const key=array?null:tokens[i++];
        const name=array?String(entries.length):JSON.parse(key);
        if (keys.has(name)) duplicates++;
        keys.add(name);
        entries.push({name,key,value:node(depth+1)});
      }
      i++;
      return {token,end,entries};
    }
    const root=node(0);
    return {root,count,duplicates};
  }
  function format(root,spaces=2,sort=false) {
    const gap=' '.repeat(spaces);
    let padding=0;
    function visit(n,indent) {
      if (!n.entries) return n.token;
      const entries=sort && n.token==='{'?[...n.entries].sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0):n.entries;
      if (!entries.length) return n.token+n.end;
      const next=indent+gap;
      padding+=next.length*entries.length;
      if (padding>6000000) throw Error('complex');
      const line=spaces?'\n'+next:'';
      return n.token+line+entries.map(e=>(e.key===null?'':e.key+(spaces?': ':':'))+visit(e.value,next)).join(','+line)+
        (spaces?'\n'+indent:'')+n.end;
    }
    return visit(root,'');
  }
  function convert(text,op,spaces=2) {
    if (op==='escape') return JSON.stringify(text);
    if (op==='unescape') {
      const result=JSON.parse(text);
      if (typeof result!=='string') throw Error('string');
      return result;
    }
    const {root}=parse(text);
    return format(root,op==='minify'?0:spaces,op==='sort');
  }
  function encode(bytes,url=false,padding=true) {
    let raw='';
    for (let i=0;i<bytes.length;i+=24576) raw+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
    if (url) raw=raw.replaceAll('+','-').replaceAll('/','_');
    return padding?raw:raw.replace(/=+$/,'');
  }
  function decode(text) {
    const str=text.trim().replace(/^data:[^,]*;base64,/i,'').replace(/\s/g,'').replaceAll('-','+').replaceAll('_','/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(str) || str.length%4===1 || (str.includes('=') && str.length%4)) throw Error('base64');
    const raw=atob(str);
    const bytes=new Uint8Array(raw.length);
    for (let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
    return bytes;
  }
  function utf8(bytes) {
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  }
  return {parse,format,convert,encode,decode,utf8};
})();
