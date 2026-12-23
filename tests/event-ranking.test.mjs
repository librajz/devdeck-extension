import test from 'node:test';
import assert from 'node:assert/strict';
import {rankEvents} from '../research/event-ranking.mjs';

const end='2026-12-23T04:00:00Z';
const windows=[
 {id:'daily',start:'2026-12-23T00:00:00+08:00',end},
 {id:'weekly',start:'2026-12-21T00:00:00+08:00',end},
 {id:'monthly',start:'2026-12-01T00:00:00+08:00',end}
];
const event=(id,repoId,type='WatchEvent',time='2026-12-23T03:00:00Z')=>
 ({id:String(id),type,created_at:time,repo:{id:repoId,name:'demo/'+repoId},payload:{action:'started'}});
test('event ranking never excludes low cumulative repositories and deduplicates archived retries',()=>{
 const rows=[...Array.from({length:10},(_,i)=>event(i+1,1)),
   ...Array.from({length:400},(_,i)=>event(i+1000,2))];
 const metadata=new Map([['1',{fullName:'big/popular',totalStars:500000}],['2',{fullName:'new/fast',totalStars:500}]]);
 const result=rankEvents([...rows,...rows],{windows,metadata});
 for(const p of result.periods){
  assert.equal(p.rows[0].repoId,'2');
  assert.equal(p.rows[0].value,400);
  assert.equal(p.rows[1].value,10);
 }
 assert.equal(result.scope,'provided-events');
 assert.equal(result.kind,'additions');
 assert(!JSON.stringify(result).includes('totalStars'));
});
test('calendar windows use event time and caller timezone boundaries, including late arrivals',()=>{
 const records=[event(1,1,'WatchEvent','2026-12-22T15:59:59Z'),
  event(2,1,'WatchEvent','2026-12-22T16:00:00Z'),event(3,1,'WatchEvent',end)];
 const result=rankEvents(records,{windows});
 assert.equal(result.periods[0].rows[0].value,1);
 assert.equal(result.periods[1].rows[0].value,2);
 const late=rankEvents([...records,event(4,1,'WatchEvent','2026-12-22T16:30:00Z')],{windows});
 assert.equal(late.periods[0].rows[0].value,2);
});
test('keyword eligibility applies before ranking and does not truncate the full ranking first',()=>{
 const records=[...Array.from({length:30},(_,i)=>event(i+1,1)),event(100,2)];
 const result=rankEvents(records,{windows,limit:1,eligibleRepoIds:new Set([2])});
 assert.equal(result.periods[0].rows[0].repoId,'2');
 assert.equal(result.periods[0].rows[0].rank,1);
 assert.equal(result.periods[0].rows[0].value,1);
});
test('fork and star records remain separate and unsupported or unstar actions never become net counts',()=>{
 const records=[event(1,1),event(2,2,'ForkEvent'),event(3,2,'ForkEvent'),
  {...event(4,1),payload:{action:'deleted'}},{type:'PushEvent'}];
 const result=rankEvents(records,{windows,metric:'forks'});
 assert.equal(result.periods[0].rows[0].value,2);
 assert.equal(result.periods[0].rows[0].additions.daily.stars,0);
 assert.equal(rankEvents([],{windows}).periods[0].rows.length,0);
});
test('bad events, conflicting identifiers and ambiguous windows fail instead of silently changing counts',()=>{
 assert.throws(()=>rankEvents(null,{windows}));
 assert.throws(()=>rankEvents([],{windows:[]}));
 assert.throws(()=>rankEvents([],{windows,metric:'score'}));
 assert.throws(()=>rankEvents([],{windows,limit:0}));
 assert.throws(()=>rankEvents([],{windows:[{id:'d',start:end,end}]}));
 assert.throws(()=>rankEvents([],{windows:[{id:'d',start:'2026-12-23',end}]}));
 assert.throws(()=>rankEvents([],{windows:[windows[0],windows[0]]}));
 assert.throws(()=>rankEvents([{...event(1,1),created_at:'invalid'}],{windows}));
 assert.throws(()=>rankEvents([event(1,1),event(1,2)],{windows}));
});
