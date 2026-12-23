// Offline reference implementation. No network, server, credentials or persistent cache.
// A production implementation should aggregate in a database with a unique event_id index.
export function rankEvents(events,{windows,metric='stars',limit=20,eligibleRepoIds=null,metadata=new Map()}={}) {
  if (!Array.isArray(events) || !Array.isArray(windows) || !windows.length ||
      !['stars','forks'].includes(metric) || !Number.isInteger(limit) || limit<1)
    throw Error('invalid options');
  const ranges=windows.map(w=>{
    const start=Date.parse(w.start),end=Date.parse(w.end);
    const zoned=value=>typeof value==='string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
    if (!w.id || !zoned(w.start) || !zoned(w.end) || !Number.isFinite(start) ||
        !Number.isFinite(end) || start>=end) throw Error('invalid window');
    return {...w,start,end};
  });
  if (new Set(ranges.map(w=>w.id)).size!==ranges.length) throw Error('duplicate windows');
  const allowed=eligibleRepoIds===null?null:new Set([...eligibleRepoIds].map(String));
  const seen=new Map(),repos=new Map();
  for (const event of events) {
    const star=event?.type==='WatchEvent' && event.payload?.action==='started';
    const fork=event?.type==='ForkEvent';
    if (!star && !fork) continue;
    const id=String(event.id||''),repoId=String(event.repo?.id||''),at=Date.parse(event.created_at);
    if (!id || !repoId || !Number.isFinite(at) || !event.repo?.name) throw Error('invalid event');
    const fingerprint=[repoId,at,event.type].join('|');
    if (seen.has(id)) {
      if (seen.get(id)!==fingerprint) throw Error('conflicting event id');
      continue;
    }
    seen.set(id,fingerprint);
    if (allowed && !allowed.has(repoId)) continue;
    if (!ranges.some(w=>at>=w.start && at<w.end)) continue;
    let row=repos.get(repoId);
    if (!row) {
      row={repoId,fullName:metadata.get(repoId)?.fullName||event.repo.name,
        additions:Object.fromEntries(ranges.map(w=>[w.id,{stars:0,forks:0}]))};
      repos.set(repoId,row);
    }
    for (const w of ranges) if (at>=w.start && at<w.end) row.additions[w.id][star?'stars':'forks']++;
  }
  return {scope:'provided-events',kind:'additions', // Neither net changes nor a claim of global coverage.
    periods:ranges.map(w=>({id:w.id,start:new Date(w.start).toISOString(),end:new Date(w.end).toISOString(),
      rows:[...repos.values()].filter(r=>r.additions[w.id][metric]>0)
        .sort((a,b)=>b.additions[w.id][metric]-a.additions[w.id][metric] || a.fullName.localeCompare(b.fullName))
        .slice(0,limit).map((r,i)=>({...r,rank:i+1,value:r.additions[w.id][metric]}))}))};
}
