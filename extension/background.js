'use strict';
importScripts('core.js','data.js','direct.js','updates.js','event-search.js','rankings.js');

const storage = chrome.storage.local;
const request = GitData.queue({storage,request:fetch});
const service = GitData.create({storage,request});
const additions = GitDirect.create({storage,request});
const rankings = GitRankings.create({storage,request:fetch});
const updates = GitUpdates.create({storage,request,current:chrome.runtime.getManifest().version});
const alarm = 'gitpulse-snapshot';
const {keys} = GP;

async function setup() {
  const {snapshotMinutes,backgroundEnabled}=GP.state(await storage.get(keys.settings)).settings;
  const current=await chrome.alarms.get(alarm);
  const minutes=backgroundEnabled?snapshotMinutes:0;
  if (!minutes && current) await chrome.alarms.clear(alarm);
  else if (minutes && current?.periodInMinutes!==minutes)
    await chrome.alarms.create(alarm,{periodInMinutes:minutes,delayInMinutes:minutes});
  await service.maintain();
}

async function install() {
  const saved = await storage.get(storage.getKeys?keys.snapshots:null);
  const names=storage.getKeys?await storage.getKeys():Object.keys(saved);
  const legacy = names.filter(key => key.startsWith('gitpulse.cache.v2.') ||
    key.startsWith('gitpulse.results.v3.') || key.startsWith('gitpulse.events.v1.'));
  if (legacy.length) await storage.remove(legacy);
  await setup();
  if (saved[keys.snapshots]?.version === 2) await storage.remove(keys.snapshots);
}
chrome.runtime.onInstalled.addListener(install);
chrome.runtime.onStartup.addListener(setup);
chrome.alarms.onAlarm.addListener(event => {
  if (event.name === alarm) service.snapshot(true).catch(() => {});
});
chrome.action.onClicked.addListener(() => chrome.tabs.create({url:chrome.runtime.getURL('newtab.html')}));

async function handle(message) {
  switch (message.type) {
    case 'release': return updates.check(!!message.force);
    case 'query': return message.input?.events ? rankings.query(message.input,!!message.force) : service.query(message.input,!!message.force);
    case 'additions': {
      const {input,items,force}=message;
      if (!Array.isArray(items) || input.events || input.period==='all') return;
      const result=await additions.query({items},input,!!force);
      return {ts:result.ts,warning:result.warning,until:result.until,
        items:result.items.map(({fullName,growth})=>({fullName,counts:growth[input.period]}))};
    }
    case 'clear': await rankings.clear();await additions.clear();return service.clear();
    case 'settings': {
      const old = await storage.get(keys.settings);
      const settings = GP.state({[keys.settings]:message.settings}).settings;
      if ((old[keys.settings]?.githubToken || '') !== settings.githubToken) {
        await additions.clear();
        await service.clear(true);
      }
      await storage.set({[keys.settings]:settings});
      await setup();
      return;
    }
    case 'snapshot': return service.snapshot(true);
    default: throw new Error('unsupported');
  }
}

chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (sender.id !== chrome.runtime.id || !message?.type) return false;
  handle(message).then(value => reply({ok:true,value}), err => reply({
    ok:false,code:typeof err.code === 'string' ? err.code : 'storage',until:err.until
  }));
  return true;
});
