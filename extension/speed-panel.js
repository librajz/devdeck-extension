'use strict';

globalThis.GPSpeedPanel=({pane,t,message})=>{
  const view=GPSpeedView(pane);
  const phases={warm:t('正在连接测速节点','Warming up'),ping:t('正在测量延迟','Checking latency'),
    down:t('正在测试下载','Downloading'),up:t('正在测试上传','Uploading'),done:t('测试完成','Complete')};
  const history=[];
  const empty=()=>({times:[],step:0,total:1});
  let mode='quick',task,runId=0,result=empty(),status='';
  function draw() {
    const usage=mode==='latency'?t('12 次采样','12 samples'):t('预计流量 ','Approx. ')+(mode==='full'?'30 MB':'6 MB');
    const hint=status||phases[result.phase]||t('准备就绪','Ready');
    view.render({t,mode,result,history,runId,busy:!!task,status:hint,usage});
  }
  function cancel() {
    if (!task) return;
    task.abort();task=null;
    status=t('已停止','Stopped');
    draw();
  }
  async function run() {
    const job=task=new AbortController();
    message();
    runId++;
    status='';
    result={...empty(),phase:'warm'};
    draw();
    try {
      const final=await GPNetwork.measure(mode,{request:globalThis.fetch,signal:job.signal,
        progress:r=>{if (job===task) {result=r;draw();}}});
      if (job!==task) return;
      history.unshift({time:new Date().toLocaleTimeString(),...final});
      history.length=Math.min(5,history.length);
    } catch (e) {
      if (job!==task) return;
      status=t('未完成','Incomplete');
      message(e.message==='timeout'?t('测速超时','Test timed out'):t('测速失败，请重试','Test failed. Try again.'));
    } finally {if (job===task) {task=null;draw();}}
  }
  pane.onclick=e=>{
    const id=e.target.closest('[data-op]')?.dataset.op;
    if (id==='start') return task?cancel():run();
    if (id && !task) {
      mode=id;
      runId++;
      result=empty();
      status='';
      message();
      draw();
    }
  };
  draw();
  return {hide:cancel,dispose:view.dispose};
};
