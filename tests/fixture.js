'use strict';
// Offline example data, excluded from the extension.
(() => {
  const {keys}=GP;
  const now=Date.now();
  const descriptions=[
    '推理模型的使用示例和评估记录。','将文档转换为 Markdown，便于检索和整理。','面向开发者的编程工具。',
    '用图结构编排智能体任务。','跨平台桌面应用。','在 Python 项目中调用 OpenAI API。',
    '用于机器学习模型训练与部署的开源工具。','使用 React 构建 Web 应用。','用组件构建交互式用户界面。',
    '用于构建 Web 界面的 React 组件库。','轻量语言模型与应用示例。','加载预训练模型，处理文本、图像和音频。',
    '面向大语言模型的推理和服务框架。','优化模型训练和微调时的显存使用。','在本地运行和管理大语言模型。',
    '从 TypeScript 和 JavaScript 应用中访问本地模型。','编排多个智能体协作处理任务。','文本向量、检索与重排工具。'
  ];
  const rows=[
    ['deepseek-ai/DeepSeek-R1',192000,54000,'Python','ai'],
    ['microsoft/markitdown',167000,32000,'Python','tools'],
    ['bytedance/Trae',98000,28000,'TypeScript','tools'],
    ['langchain-ai/langgraph',72000,21000,'Python','ai'],
    ['clash-verge-rev/clash-verge-rev',61000,19000,'Rust','tools'],
    ['openai/openai-python',44000,7900,'Python','ai'],
    ['tensorflow/tensorflow',190000,74000,'C++','ai'],
    ['vercel/next.js',127000,28000,'TypeScript','web'],
    ['facebook/react',231000,46000,'JavaScript','web'],
    ['mui/material-ui',92000,31000,'TypeScript','web'],
    ['microsoft/phi',41000,6500,'Python','ai'],
    ['huggingface/transformers',139000,28000,'Python','ai'],
    ['vllm-project/vllm',46000,7100,'Python','ai'],
    ['unslothai/unsloth',32000,3900,'Python','ai'],
    ['ollama/ollama',52000,4900,'Go','ai'],
    ['lmstudio-ai/lmstudio.js',30000,2800,'TypeScript','ai'],
    ['crewAIInc/crewAI',24000,3100,'Python','ai'],
    ['FlagOpen/FlagEmbedding',19000,3400,'Python','ai']
  ].map(([fullName,stars,forks,language,topic],i)=>({
    fullName,stars,forks,topics:[topic],language,description:descriptions[i],
    delta:2400-100*i
  }));
  const data=JSON.parse(localStorage.getItem('gitpulse-demo') || 'null') || {
    [keys.watch]:['AI','agent','rag','llm'],
    [keys.favorites]:location.protocol==='file:'?[]:rows.slice(9,16).map((r,i)=>({...r,category:['AI','工具','工作','学习'][i%4],addedAt:now-i*2*86400000}))
  };
  const calls=[],checks=[];
  globalThis.demo={calls,data,checks,feedCalls:[]};
  if (location.protocol==='file:') {
    // Never start WebRTC or make a request in the local preview.
    demo.localIP='8.8.8.8';
    demo.exitIP='1.1.1.1';
    function mockNetwork() {
      if (!globalThis.GPNetwork || !globalThis.GPTools) return;
      document.removeEventListener('load',mockNetwork,true);
      GPNetwork.stun=async()=>demo.localIP?GPTools.address(demo.localIP):null;
      GPTools.lookup=async ip=>({...GPTools.address(ip),location:'中国 · 上海市',isp:'示例宽带 · 离线模拟',
        asn:'AS64513',zone:'Asia/Shanghai'});
      GPNetwork.exitIP=async()=>demo.exitIP?GPNetwork.quality({ip:demo.exitIP,asOrganization:'示例网络 · 离线模拟',
        countryCode:'CN',region:'浙江省',city:'杭州市',asn:64512,timezone:'Asia/Shanghai',
        fraudScore:12,isResidential:false,isBroadcast:false}):null;
    }
    document.addEventListener('load',mockNetwork,true);
    mockNetwork();
  }
  const storage={
    get:async keys=>structuredClone(Object.fromEntries([keys].flat().map(k=>[k,data[k]]))),
    set:async values=>{ Object.assign(data,structuredClone(values));localStorage.setItem('gitpulse-demo',JSON.stringify(data)); }
  };
  globalThis.chrome ||= {};
  chrome.storage={local:storage};
  chrome.runtime={getManifest:()=>({version:'1.0.0'}),sendMessage:async ({type,input,settings,items:requested,source})=>{
    if(source==='feed'){
      demo.feedCalls.push(input.url);
      const address=new URL(input.url);
      if(address.hostname!=='example.org')return {ok:false,code:'network'};
      const names=['浏览器扩展的模块化设计','如何让新标签页更轻量','用声明式规则解析数据','本地工作台的布局实践'];
      const text=address.pathname.endsWith('.xml')?'<rss><channel>'+names.map((name,i)=>
        '<item><title>'+name+'</title><link>https://example.org/post/'+i+'</link><pubDate>2026-12-'+(24-i)+'</pubDate>'+
        '<description>开发手记 · 第 '+(24-i)+' 期</description></item>').join('')+'</channel></rss>':
        JSON.stringify({data:{items:names.map((name,i)=>({name,score:426-i*57,url:'/post/'+i,author:{name:'开发者周刊'}})),count:128}});
      return {ok:true,value:{text,ts:Date.now()}};
    }
    if(type==='release') return {ok:true,value:{status:'ok',current:'1.0.0',latest:'1.0.0',available:false}};
    if(type==='settings') await storage.set({[keys.settings]:settings});
    if(type==='additions') {
      checks.push(input);
      const items=requested.map(({fullName})=>{
        const i=rows.findIndex(r=>r.fullName===fullName);
        const counts={stars:null,forks:null};
        if (input.period==='daily') {
          if (i===0) counts.stars=847;
          if (i===1) counts.forks=40;
          if (i===6) counts.forks=91;
          if (i===14) counts.stars=571;
        }
        return {fullName,counts};
      });
      return {ok:true,value:{ts:Date.now(),items}};
    }
    if(type!=='query') return {ok:true,value:{recorded:20}};
    calls.push(input);
    await new Promise(resolve=>setTimeout(resolve,input.period==='weekly'?500:25));
    if (input.keyword==='error' || input.keyword==='error in:name') return {ok:false,code:'network'};
    const ids=input.keyword || input.terms?.length?[5,3,10,11,12,13,14,15,16,17]:[0,1,2,3,4,5,6,7,8,9];
    let items=ids.map(i=>rows[i]).filter(r=>input.language==='all'||input.language===r.language);
    items=items.map((r,candidate)=>{
      const i=rows.indexOf(r);
      const stars=[842,705,616,510,437,372,261,175,94,57,233,398,267,178,569,135,109,76][i];
      const forks=[68,39,79,57,42,23,91,15,12,-3,51,39,28,18,65,12,11,7][i];
      const growth={daily:{stars,forks},weekly:{stars:1120+i*170,forks:95+i*17},
        monthly:{stars:i===9||i===17?8954:7924-i*210,forks:384+i*57}};
      const values=[0,2,1,7,9,9,16,17,14,16,23,24];
      const n=r[input.metric],delta=growth.daily[input.metric];
      const series=values.map((x,j)=>Math.round(n-delta-560+(x+Math.sin(i*5+j*1.37)*4)*18));
      return {...r,candidate,growth,series:[...series,n-delta,n]};
    });
    if (input.keyword && input.keyword!=='AI') items=[...items.slice(1),items[0]].filter(Boolean);
    if (input.keyword==='none') items=[];
    const eventPreview=location.protocol==='file:' && input.events;
    const paged=eventPreview || input.language==='all' && !GP.plan(input).trending && (input.pageSize>=50 || (input.keyword==='AI' || input.keyword.includes(' OR '))) && input.keyword!=='none';
    if (paged) {
      if (input.page>1) items=[];
      const offset=(input.page-1)*input.pageSize;
      for (let i=offset+items.length-9;i<=offset+input.pageSize-10;i++) {
        const n=Math.max(101,4000-i*27);
        items.push({fullName:'sample/repository-'+String(i).padStart(2,'0'),language:'Go',description:'离线分页示例',
          candidate:9+i,stars:n,forks:Math.max(5,500-i),series:[n-30,n-20,n-18,n-10,n],
          growth:{daily:{stars:45-i,forks:i%6},weekly:{stars:240-i,forks:42-i},monthly:{stars:820-i,forks:137-i}}});
      }
      items=items.slice(0,input.pageSize);
    }
    if (eventPreview) return {ok:true,value:GP.project({source:'events',ts:now,more:false,eventStatus:'ready',
      eventDate:new Date(now+8*3600000).toISOString().slice(0,10),
      eventMeta:{partial:true,startedAt:new Date(now-5*86400000).toISOString(),generatedAt:new Date(now).toISOString(),
        collectedThrough:new Date(now-3600000).toISOString(),timeZone:'Asia/Shanghai',keyword:!!input.terms,
        keywordRankingConfirmed:true,repositories:80000,metadataRepositories:25000,metadataPending:55000,
        metadataUnindexed:54900,metadataUnavailable:100,metadataProgress:{status:'estimated',etaHours:4}},
      items:items.map(r=>({...r,metadataAt:now,growth:Object.fromEntries(Object.entries(r.growth).map(([p,c])=>[p,{...c,stars:Math.max(0,c.stars),forks:Math.max(0,c.forks),partial:true}]))}))},input)};
    return {ok:true,value:GP.project({source:GP.plan(input).trending?'trending':'search',items,ts:now,more:paged && input.page*input.pageSize<1000},input)};
  }};
})();
