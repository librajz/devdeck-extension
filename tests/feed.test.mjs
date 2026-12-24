import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import '../extension/runtime.js';
import '../extension/feed-core.js';
import '../extension/feed-format.js';
import '../extension/feed-request.js';
const {JSDOM}=createRequire(import.meta.url)(process.env.JSDOM_PATH || 'jsdom');
globalThis.DOMParser=new JSDOM('').window.DOMParser;
const {normalize,endpoint,signature,fields}=GPFeeds;
const config=(overrides={})=>normalize({id:'feed-12345678',kind:'json',url:'https://data.example.com/news',...overrides});
const parse=(source,options)=>GPFeedFormat.parse(config(options),source);
test('feed declarations reject unsafe addresses, credentials and executable rules',()=>{
  for(const url of ['file:///a','http://example.com','https://localhost','https://127.1','https://0x7f000001',
    'https://[::1]','https://home.lan','https://test.local','https://host.example:8443',
    'https://a:b@site.example','https://site.example?api_key=test','https://site.example/?access_token=example',
    'https://','https://*.example.com','https://site.example?Signature=x'])
    assert.throws(()=>endpoint(url));
  assert.equal(endpoint('https://Site.example/path?q=1#fragment'),'https://site.example/path?q=1');
  for(const spec of [{kind:'bad'},{limit:21},{limit:0},{minutes:4},{minutes:1441},{id:'fake'}])assert.throws(()=>config(spec));
  for(const path of ['a.__proto__.value','constructor','a..b','items[*]','z()','a.b;','<x>','a.'.repeat(14)+'b'])
    assert.throws(()=>fields(path));
  assert.deepEqual(fields('$.list[0].名称'),['list','0','名称']);
  assert.equal(signature(config()),signature(config({title:'new',minutes:60,mode:'cards'})));
  assert.notEqual(signature(config()),signature(config({kind:'rss'})));
  assert.equal(config({mode:'bad',sort:'bad',minutes:0}).mode,'list');
});
test('JSON maps nested arrays and objects, preserves zeros and booleans, sorts before limiting',()=>{
  const source=JSON.stringify({items:[{results:[{n:{name:'first'},a:0,date:'2025-01-02'},
    {n:{name:'next'},a:300,date:'2024-01-02',url:'/article'}]}]});
  const rules={items:'items[0].results',title:'n.name',value:'a'};
  const rows=parse(source,{rules,sort:'value',limit:1});
  assert.equal(rows.length,1);assert.equal(rows[0].title,'next');assert.equal(rows[0].link,'https://data.example.com/article');
  assert.equal(parse(source,{rules,sort:'date'})[0].value,'0');
  assert.equal(parse('{"data":{"num":0}}',{mode:'number',rules:{value:'data.num'}})[0].value,'0');
  assert.equal(parse('{"items":[{"score":2}],"total":7}',{mode:'number',rules:{items:'$',value:'total'}})[0].value,'7');
  assert.equal(parse('false',{mode:'number'})[0].value,'false');
  assert.equal(parse('{"list":["one","two"]}')[1].title,'two');
  assert.deepEqual(parse('[]'),[]);
  assert.equal(parse('[{"title":"ok","link":"javascript:test","value":4}]')[0].link,'');
  assert.equal(parse('[{"title":"a","description":"<img src=x>safe"}]')[0].summary,'safe');
  assert.throws(()=>parse('bad'),{code:'json'});
  assert.throws(()=>parse('{}',{rules:{items:'x'}}),{code:'path'});
  assert.throws(()=>parse('[{"abc":1}]'),{code:'fields'});
  assert.throws(()=>parse(' '.repeat(GPFeeds.maxBytes+1)),{code:'format'});
});
test('RSS, Atom, RDF and mapped namespaced elements use inert text and HTTPS links',()=>{
  const rss=(body,opts={})=>parse(body,{kind:'rss',...opts});
  const doc='<rss xmlns:dc="urn:test"><channel><item><title>A &amp; B</title><link>https://one.example/article</link>'+
    '<description><![CDATA[<b>safe</b><img src="https://invalid.example/">]]></description><dc:date>2025-01-02</dc:date><score val="9"/></item></channel></rss>';
  const item=rss(doc,{rules:{items:'rss.channel.item',value:'score.@val'}})[0];
  assert.equal(item.summary,'safe');assert.equal(item.title,'A & B');assert.equal(item.value,'9');
  assert.equal(item.time,Date.parse('2025-01-02'));
  const atom='<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Entry</title><link href="/self" rel="self"/>'+
    '<link rel="alternate" href="/item"/><summary>Summary</summary></entry></feed>';
  assert.equal(rss(atom)[0].link,'https://data.example.com/item');
  assert.equal(rss('<rdf:RDF xmlns:rdf="urn:test"><item><title>RDF</title></item></rdf:RDF>')[0].title,'RDF');
  assert.deepEqual(rss('<rss><channel/></rss>'),[]);
  assert.throws(()=>rss(doc,{rules:{items:'test.item'}}),{code:'path'});
  assert.throws(()=>rss(doc,{rules:{items:'foo'}}),{code:'path'});
  for(const data of ['<!DOCTYPE a><rss/>','<html/>','<rss>','<?xml-stylesheet href="a"?><rss/>'])assert.throws(()=>rss(data),{code:'xml'});
});
test('feed requests are anonymous, deduplicated, size-bound and throttled',async()=>{
  let hits=0;
  const url=config().url;
  const service=GPFeedRequest.create({request:async(u,opts)=>{
    hits++;
    assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(opts.method,'GET');
    return new Response('hi');
  }});
  const results=await Promise.all([service.query({url}),service.query({url})]);
  assert.equal(hits,1);assert.equal(results[0].text,'hi');
  for(const [reply,code] of [[new Response('abc',{headers:{'content-length':9999999}}),'oversize'],
    [new Response('a'.repeat(GPFeeds.maxBytes+1)),'oversize'],[new Response(null,{status:204}),'format'],
    [new Response('',{status:403}),'denied'],[new Response('',{status:500}),'http']]){
    await assert.rejects(GPFeedRequest.create({request:async()=>reply}).query({url}),{code});
  }
  let n=0;
  const limited=GPFeedRequest.create({request:async()=>{n++;return new Response(null,{status:429});}});
  for (let i=0;i<2;i++)await assert.rejects(limited.query({url}),{code:'limited'});
  assert.equal(n,1);
  await assert.rejects(GPFeedRequest.create({request:async()=>{throw Error('bad');}}).query({url}),{code:'network'});
});
test('up to two requests run, clear rejects queued and active jobs, timeout aborts',async()=>{
  const url=config().url;
  let n=0;
  const request=async(u,{signal})=>new Promise((resolve,reject)=>{
    n++;
    signal.addEventListener('abort',()=>reject(new Error('cancel')));
  });
  const service=GPFeedRequest.create({request});
  const result=Promise.allSettled([0,1,2,3].map(i=>service.query({url:url+i})));
  assert.equal(n,2);
  service.clear();
  assert((await result).every(r=>r.reason.code==='changed'));
  await assert.rejects(GPFeedRequest.create({request,timeout:5}).query({url}),{code:'timeout'});
});
