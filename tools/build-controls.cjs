'use strict';
const fs=require('node:fs');
const path=require('node:path');
const deps=process.env.NODE_PATH || path.resolve('node_modules');
const result=require('esbuild').buildSync({
  entryPoints:['tools/controls.jsx'],bundle:true,minify:true,metafile:true,format:'iife',
  outfile:'extension/controls.js',target:'chrome110',nodePaths:[deps],legalComments:'inline',
  define:{'process.env.NODE_ENV':'"production"'}
});
const notices=new Map();
for (const file of Object.keys(result.metafile.inputs)) {
  const parts=path.resolve(file).split('/node_modules/');
  if (parts.length<2) continue;
  const name=parts.pop().match(/^(@[^/]+\/)?[^/]+/)[0];
  const dir=path.join(parts.join('/node_modules/'),'node_modules',name);
  const meta=JSON.parse(fs.readFileSync(path.join(dir,'package.json')));
  const key=meta.name+' '+meta.version;
  if (notices.has(key)) continue;
  const license=fs.readdirSync(dir).find(s=>/^licen[cs]e(\.(md|txt))?$/i.test(s));
  if (!license && name.startsWith('@radix-ui/') && meta.license==='MIT') {
    notices.set(key,fs.readFileSync(path.join(deps,'@radix-ui/react-select/LICENSE'),'utf8').trim());
    continue;
  }
  if (!license && String(meta.author).startsWith('Anton Korzunov') && meta.license==='MIT') {
    notices.set(key,fs.readFileSync(path.join(deps,'react-remove-scroll/LICENSE'),'utf8').trim());
    continue;
  }
  if (!license) throw new Error('Missing license for '+key);
  notices.set(key,fs.readFileSync(path.join(dir,license),'utf8').trim());
}
const text=[...notices].sort().map(([name,license])=>name+'\n\n'+license).join('\n\n');
fs.writeFileSync('extension/LICENSE-controls.txt',text.replace(/\r\n/g,'\n').replace(/[ \t]+$/gm,'')+'\n');
console.log('Bundled',notices.size,'local packages with license notices');
