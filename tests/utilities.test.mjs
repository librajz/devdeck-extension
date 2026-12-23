import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/qr-code.js';
import '../extension/utilities.js';
const {address,lookup,parseTime,timeValues,paintCode,readCode}=GPTools;
test('IP detection accepts canonical IPv4 and IPv6, keeps special addresses local and rejects paths',()=>{
  for (const [value,kind] of [['','self'],['10.1.2.3','private'],['192.168.1.1','private'],['172.31.1.1','private'],
    ['8.8.8.8','public'],['100.65.12.1','special'],['169.254.1.9','link'],['127.0.0.1','loopback'],
    ['2001:db8::1','special'],['fc00::1','private'],['::ffff:192.168.1.1','private'],['::1','loopback'],
    ['fe80::1','link'],['2606:4700:4700::1111','public'],['203.0.113.1','special'],['0.0.0.0','special']]) {
    assert.equal(address(value).kind,kind,value);
  }
  for (const v of ['localhost','1.2.3.256','2001::1::2','1.2.3.4/path','abc:80:','1.1.1.1:80','8.8.08.8','::%abc']) assert.equal(address(v),null,v);
});
test('lookup accepts only public addresses and checks the response from the fixed host',async()=>{
  let calls=0;

  const request=async (url,opts)=>{
    assert.equal(url,'https://ipwho.is/8.8.8.8?lang=zh-CN');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.redirect,'error');
    calls++;
    return Response.json({success:true,ip:'8.8.8.8',country:'Test',city:'City',connection:{isp:'Network',asn:100}});
  };
  const ctrl=new AbortController();
  for (const ip of ['invalid','192.168.0.1','::1','fc00::2','']) await assert.rejects(lookup(ip,request,ctrl.signal));
  assert.equal(calls,0);

  const out=await lookup('8.8.8.8',request,ctrl.signal);
  assert.equal(out.location,'Test · City');
  assert.equal(out.asn,'AS100');
  for (const data of [{success:false},{success:true,ip:'127.0.0.1'},{success:true,ip:'1.1.1.1'}]) {
    await assert.rejects(lookup('8.8.8.8',async()=>Response.json(data),ctrl.signal),/invalid-response/);
  }
  await assert.rejects(lookup('8.8.8.8',async()=>new Response('',{status:429}),ctrl.signal),/network/);
  ctrl.abort();
  await assert.rejects(lookup('8.8.8.8',request,ctrl.signal),/cancelled/);
  assert.equal(calls,1);
});
test('IP details accept equivalent IPv6 forms and reject a different endpoint',async()=>{
  const {signal}=new AbortController();
  const ip='2606:4700:4700::1111';
  const resolved=await lookup(ip,async (url,options)=>{
    assert.equal(url,'https://ipwho.is/'+ip+'?lang=zh-CN');
    assert.equal(options.cache,'no-store');
    assert.equal(options.referrerPolicy,'no-referrer');
    return Response.json({success:true,ip:'2606:4700:4700:0000:0000:0000:0000:1111'});
  },signal);
  assert.equal(resolved.ip,ip);
  const wrong=async()=>Response.json({success:true,ip:'2606:4700:4700::1112'});
  await assert.rejects(lookup(ip,wrong,signal),/invalid-response/);
});
test('explicit units, offset date strings, leap days and pre-epoch times convert correctly',()=>{
  const ms=Date.UTC(2024,1,29,17,2,3,456);
  assert.equal(parseTime('2024-02-29T17:02:03.456Z'),ms);
  assert.equal(parseTime('2024/03/01 01:02:03.456+0800'),ms);
  assert.equal(parseTime('2024-02-29T12:02:03.456-05:00'),ms);
  assert.equal(parseTime(String(ms)),ms);
  assert.equal(parseTime(String(ms/1000)),ms);
  assert.equal(parseTime('-1.25','s'),-1250);
  assert.equal(parseTime('100','ms'),100);
  assert.equal(parseTime('0'),0);
  assert.equal(parseTime('2024-2-29'),new Date(2024,1,29).getTime());
  const v=timeValues(ms);
  assert.equal(v.iso,'2024-02-29T17:02:03.456Z');
  assert.equal(v.beijing,'2024-03-01 01:02:03.456');
  assert.equal(parseTime(v.local),ms);
  assert.equal(v.millis,String(ms));
  assert.equal(v.seconds,String(Math.floor(ms/1000)));
  for (const s of ['','abc','2025-02-29','2025-05-01 24:15:00','2024-01-01 18:80:00','99999999999999999999','2024-02-29T15:15:15+25:00']) assert.equal(parseTime(s),null,s);
  assert.equal(parseTime('1.5','ms'),null);
});
test('bundled encoder and decoder round trip UTF-8 and URLs entirely offline',async()=>{
  let pixels;
  const canvas={getContext:()=>({
    fillRect(x,y,w,h){
      if(w===canvas.width) {pixels=new Uint8ClampedArray(w*h*4).fill(255);return;}
      for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++) {
        const p=(j*canvas.width+i)*4;
        pixels.fill(0,p,p+3);
      }
    }
  })};
  for (const text of ['GitPulse 你好 🎈','https://example.org/a?b=1&c=test','0123456789']) {
    paintCode(canvas,text);
    assert.equal(GPQR.read({width:canvas.width,height:canvas.height,data:pixels}),text);
  }
  assert.throws(()=>paintCode(canvas,'a'.repeat(4000)));
  for (const file of [null,{type:'image/jpeg',size:20*1024*1024},{type:'image/svg+xml',size:5}]) await assert.rejects(readCode(file),/file/);
});

test('Chinese location fallback, deduplication, coordinates and neutral timezone',async()=>{
  const request=async url=>{
    assert.equal(url,'https://ipwho.is/1.1.1.1?lang=zh-CN');
    return Response.json({ip:'1.1.1.1',success:true,country:'China',country_code:'CN',region:'上海市',city:'上海市',
      latitude:0,longitude:1,timezone:{id:'Asia/Shanghai',utc:'+08:00'}});
  };
  const val=await lookup('1.1.1.1',request,new AbortController().signal);
  assert.equal(val.location,'中国 · 上海市');
  assert.equal(val.zone,'Asia/Shanghai · UTC+08:00');
  assert.equal(val.coordinates,'0, 1');
  assert.equal(val.version,4);
});
test('IANA conversion rejects gaps and ambiguity, honors explicit offsets and subsecond precision',()=>{
  const {convert,zones}=GPTools;
  const ny='America/New_York';
  assert.ok(zones.length>300 && zones.includes('UTC'));
  assert.throws(()=>convert('2025-03-09 02:30','date','s',ny),/gap/);
  assert.throws(()=>convert('2025-11-02 01:30','date','s',ny),/overlap/);
  const a=convert('2025-11-02T01:30-04:00','date','s',ny);
  const b=convert('2025-11-02T01:30-05:00','date','s',ny);
  assert.equal(Number(b)-Number(a),3600);
  assert.equal(convert(a,'stamp','s',ny),convert(b,'stamp','s',ny));
  assert.equal(convert('0','stamp','s','Asia/Kathmandu'),'1970-01-01 05:30:00');
  assert.equal(convert('0','stamp','s','Asia/Shanghai'),'1970-01-01 08:00:00');
  for (const [unit,input] of [['s','0'],['ms','-1'],['us','1234567890456789'],['ns','-1'],['ns','1798018332123456789']]) {
    const date=convert(input,'stamp',unit,'UTC');
    assert.equal(convert(date,'date',unit,'UTC'),input);
  }
  assert.equal(convert('-0.001','stamp','s','UTC'),'1969-12-31 23:59:59.999');
  assert.equal(convert('1798018332123456789','stamp','auto','UTC').slice(-9),'123456789');
  assert.throws(()=>convert('x','stamp','auto','UTC'),/stamp/);
});

test('QR templates escape Wi-Fi and vCard punctuation, validate URLs, phone numbers and mail',()=>{
  const {payload}=GPTools;
  assert.equal(payload('wifi',{ssid:'A;B',pass:'a:b,',hidden:true}),'WIFI:T:WPA;S:A\\;B;P:a\\:b\\,;H:true;;');
  assert.equal(payload('wifi',{ssid:'guest',security:'nopass',pass:'ignored'}),'WIFI:T:nopass;S:guest;;');
  assert.throws(()=>payload('wifi',{ssid:'guest'}),/pass/);
  assert.equal(payload('url',{url:'example.org'}),'https://example.org');
  for (const url of ['javascript:alert(1)','bad link','ftp://example.com','https://a:b@example.com']) assert.throws(()=>payload('url',{url}),/url/);
  assert.match(payload('card',{name:'Me;👋',org:'one\ntwo',phone:'+86 123',url:'example.org'}),/FN:Me\\;👋\r\nORG:one\\ntwo/);
  assert.equal(payload('phone',{phone:'+86 (020) 1234'}),'tel:+860201234');
  assert.equal(payload('sms',{phone:'1234',body:'hi there'}),'sms:1234?body=hi%20there');
  assert.equal(payload('email',{email:'me@example.org',subject:'a&b'}),'mailto:me@example.org?subject=a%26b&body=');
  assert.throws(()=>payload('email',{email:'mail'}),/email/);
  assert.throws(()=>payload('phone',{phone:'oops'}),/phone/);
  for (const type of ['url','wifi','phone','email','sms','card','text']) assert.equal(payload(type,{}),'');
});
test('QR styling, contrast, logo and standalone vector exports',()=>{
  const canvas={getContext:()=>({fillRect(){},drawImage(){}})};
  const {paintCode,svg}=GPTools;
  assert.throws(()=>paintCode(canvas,'a',{ink:'#ffffff'}),/contrast/);
  assert.throws(()=>paintCode(canvas,'a',{ink:'bad'}),/color/);
  assert.throws(()=>paintCode(canvas,'a',{accent:'#fefefe'}),/contrast/);
  for (const shape of ['round','dot','bar']) {
    let drawn=0;
    const target={getContext:()=>({fillRect(){},beginPath(){},roundRect(){drawn++;},fill(){}})};
    const code=paintCode(target,'Test',{shape,accent:'#123484'});
    assert.equal(drawn,code.rects.length);
    assert.ok(drawn && code.eyes.length);
    assert.match(svg(code),/ rx="/);
    assert.match(svg(code),/path fill="#123484"/);
  }
  for (const level of ['L','M','Q','H']) {
    const code=paintCode(canvas,'<script>',{size:512,margin:6,level,ink:'#123456'});
    assert.equal(code.size,512);
    assert.ok(code.side>20);
    assert.match(svg(code),/path fill="#123456"/);
    assert.doesNotMatch(svg(code),/script/);
  }
  const logo={toDataURL:()=>'data:image/png;base64,AAAA'};
  assert.match(svg(paintCode(canvas,'abc',{logo})),/image .*href="data:image/);
  assert.deepEqual([...GPQR.archive({'001.png':new Uint8Array(8)}).slice(0,2)],[80,75]);
});
