'use strict';
// Build only from locally installed modules. Includes the encoder core and the pixel decoder.
const fs=require('node:fs');
const path=require('node:path');
const result=require('esbuild').buildSync({
  stdin:{contents:`
    import QR from 'qrcode/lib/core/qrcode';
    import Reader from 'qrcode-reader';
    import {zipSync} from 'fflate';
    globalThis.GPQR={
      create(text,level='M'){return QR.create(text,{errorCorrectionLevel:level}).modules;},
      archive(files){return zipSync(files,{level:0});},
      read(image) {
        const reader=new Reader();
        reader.decode(image);
        return reader.result?.result;
      }
    };
  `,resolveDir:process.cwd()},
  outfile:'extension/qr-code.js',target:'chrome110',format:'iife',
  bundle:true,minify:true,metafile:true,nodePaths:(process.env.NODE_PATH || '').split(path.delimiter)
});
const licenses=new Map();
for (const file of Object.keys(result.metafile.inputs)) {
  const parts=path.resolve(file).split('/node_modules/');
  if (parts.length<2) continue;
  const name=parts.pop().split('/')[0];
  if (licenses.has(name)) continue;
  const root=path.join(parts.join('/node_modules/'),'node_modules',name);
  const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version;
  const license=fs.readdirSync(root).find(v=>/^(license(\.md)?|copying)$/i.test(v));
  if (!license) throw new Error('Missing license for '+name);
  const copyright=name==='qrcode-reader'?'Copyright 2011 Lazar Laszlo (lazarsoft@gmail.com, www.lazarsoft.info)\nCopyright 2007 ZXing authors\n':'';
  licenses.set(name,name+' '+version+'\n'+copyright+'\n'+fs.readFileSync(path.join(root,license),'utf8').trim());
}
const text=[...licenses.values()].join('\n\n').replace(/\r\n/g,'\n').replace(/[ \t]+$/gm,'');
fs.writeFileSync('extension/LICENSE-qr.txt',text+'\n');
console.log([...licenses.keys()]);
