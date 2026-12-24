'use strict';
importScripts('runtime.js','config.js','core.js','transport.js','data.js','direct.js',
  'updates.js','event-search.js','rankings.js','feed-core.js','feed-request.js','sources.js');

const storage = chrome.storage.local;
const sources = GPSources.create({storage,request:fetch,current:chrome.runtime.getManifest().version});
const alarm = 'gitpulse-snapshot';
const {keys} = GP;

async function setup() {
  const {snapshotMinutes,backgroundEnabled}=GP.normalize((await storage.get(keys.settings))[keys.settings] || {});
  const current=await chrome.alarms.get(alarm);
  const minutes=backgroundEnabled?snapshotMinutes:0;
  if (!minutes && current) await chrome.alarms.clear(alarm);
  else if (minutes && current?.periodInMinutes!==minutes)
    await chrome.alarms.create(alarm,{periodInMinutes:minutes,delayInMinutes:minutes});
  await sources.maintain();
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
  if (event.name === alarm) sources.snapshot().catch(()=>{});
});
chrome.action.onClicked.addListener(() => chrome.tabs.create({url:chrome.runtime.getURL('newtab.html')}));

async function handle(message) {
  switch (message.type) {
    case 'release': return sources.release(message.force);
    case 'query': return sources.query(message);
    case 'additions': return sources.verify(message);
    case 'clear': return sources.clear();
    case 'settings': {
      const old = await storage.get(keys.settings);
      const settings = GP.normalize(message.settings || {});
      if ((old[keys.settings]?.githubToken || '') !== settings.githubToken) await sources.clear(true);
      await storage.set({[keys.settings]:settings});
      await setup();
      return;
    }
    case 'snapshot': return sources.snapshot();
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
