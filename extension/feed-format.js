'use strict';

globalThis.GPFeedFormat=(()=>{
  const {fail,keys,fields}=GPFeeds;
  const aliases={
    json:{title:['title','name','headline','label','full_name'],link:['html_url','url','link','href'],
      summary:['description','summary','excerpt','body','content_text'],date:['published_at','pubDate','created_at','updated_at','date','time'],
      value:['value','count','score','points','stargazers_count','price']},
    rss:{title:['title'],link:['link','guid','id'],summary:['description','summary','content','content:encoded'],
      date:['pubDate','published','updated','dc:date'],value:[]}
  };
  function text(value,size) {
    if(!['string','number','boolean'].includes(typeof value))return '';
    return String(value).slice(0,4096).replace(/<[^<>]{1,512}>/g,' ').replace(/&(nbsp|lt|gt|amp|quot|apos|#39);/gi,
      (_,key)=>({nbsp:' ',lt:'<',gt:'>',amp:'&',quot:'"',apos:"'",'#39':"'"})[key.toLowerCase()])
      .replace(/\s+/g,' ').trim().slice(0,size);
  }
  function link(value,base) {
    if(typeof value!=='string'||!value.trim()||value.length>1024)return '';
    try{
      const u=new URL(value,base);
      return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=1024?u.href:'';
    }catch{return '';}
  }
  function get(obj,parts) {
    for(const key of parts){
      if(!obj||typeof obj!=='object'||!Object.hasOwn(obj,key))return;
      obj=obj[key];
    }
    return obj;
  }
  function child(node,name) {
    let match;
    for(const c of node.children){
      if(c.nodeName!==name && c.localName!==name)continue;
      if(name!=='link'||!c.hasAttribute('rel')||c.getAttribute('rel')==='alternate')return c;
      match||=c;
    }
    return match;
  }
  function xmlValue(node,path) {
    for(const name of path){
      if(name.startsWith('@'))return node.getAttribute(name.slice(1));
      node=child(node,name);
      if(!node)return;
    }
    return node.getAttribute('href')||node.textContent;
  }
  function xmlRecords(body,path) {
    if(/<!(?:doctype|entity)|<\?xml-stylesheet/i.test(body))fail('xml');
    let elements=0;
    for(let i=body.indexOf('<');i>=0;i=body.indexOf('<',i+1))
      if(++elements>30000)fail('oversize');
    const doc=new DOMParser().parseFromString(body,'application/xml'),root=doc.documentElement;
    if(doc.getElementsByTagNameNS('*','parsererror').length)fail('xml');
    if(path.length){
      const names=path.slice();
      if(names[0]===root.localName||names[0]===root.nodeName)names.shift();
      let parent=root;
      while(names.length>1) {
        parent=child(parent,names.shift());
        if(!parent)fail('path');
      }
      const key=names[0];
      const rows=key?Array.from(parent.children).filter(node=>node.localName===key||node.nodeName===key):[parent];
      if(!rows.length)fail('path');
      return rows;
    }
    const name=root.localName==='feed'?'entry':'item';
    if(!['rss','RDF','feed'].includes(root.localName))fail('xml');
    return Array.from(doc.getElementsByTagNameNS('*',name));
  }
  function jsonRecords(body,path,explicit) {
    let data;
    try{data=JSON.parse(body);}catch{fail('json');}
    if(explicit)data=get(data,path);
    else if(data && typeof data==='object'&&!Array.isArray(data))
      for(const key of ['items','data','results','articles','list','entries']) {
        if(Array.isArray(data[key])){data=data[key];break;}
      }
    if(data==null)fail('path');
    return Array.isArray(data)?data:[data];
  }
  function records(feed,body) {
    if(typeof body!=='string'||body.length>GPFeeds.maxBytes)fail('format');
    body=body.trim();
    const xml=feed.kind==='rss',rules=feed.rules;
    const list=fields(rules.items||'');
    const source=xml?xmlRecords(body,list):jsonRecords(body,list,!!rules.items);
    const maps=Object.fromEntries(keys.map(key=>[key,rules[key]?[fields(rules[key],xml)]:
      aliases[feed.kind][key].map(field=>[field])]));
    const rows=[],read=xml?xmlValue:get;
    for(const record of source.slice(0,1000)){
      if(record==null)continue;
      const pick=key=>{
        for(const path of maps[key]){
          const value=read(record,path);
          if(value!=null && value!=='')return value;
        }
      };
      const scalar=typeof record!=='object'?record:undefined;
      const title=text(pick('title')??(rules.title?null:scalar),160);
      const value=text(pick('value')??(rules.value?null:scalar),64);
      if(!title&&!value)continue;
      const date=String(pick('date')??'').slice(0,72);
      const timestamp=/^\d{10,13}$/.test(date)?Number(date)*(date.length===10?1000:1):Date.parse(date);
      rows.push({title,value,link:link(pick('link'),feed.url),summary:text(pick('summary'),256),
        time:Number.isFinite(timestamp)?timestamp:null});
    }
    if(!rows.length&&source.length)fail('fields');
    return rows;
  }
  function select(feed,records) {
    const number=feed.mode==='number';
    const rows=number?records.filter(row=>row.value):feed.sort==='source'?records:records.slice();
    if(!rows.length&&records.length)fail('fields');
    if(feed.sort==='date')rows.sort((a,b)=>(b.time??-Infinity)-(a.time??-Infinity));
    if(feed.sort==='value'){
      const amount=row=>row.value&&Number.isFinite(Number(row.value))?Number(row.value):-Infinity;
      rows.sort((a,b)=>amount(b)-amount(a));
    }
    return rows.slice(0,number?1:feed.limit);
  }
  const parse=(feed,body)=>select(feed,records(feed,body));
  return {parse,records,select,link};
})();
