import {readFileSync,writeFileSync} from 'node:fs';
const read=path=>readFileSync(path,'utf8');
const html=read('extension/newtab.html')
  .replace('<head>','<head>\n  <meta http-equiv="Content-Security-Policy" content="default-src \'self\'; style-src \'self\' \'unsafe-inline\'; connect-src \'none\'; img-src \'self\'">')
  .replaceAll('src="','src="extension/').replaceAll('href="','href="extension/')
  .replace('  <script defer src="extension/newtab.js">','  <script defer src="tests/fixture.js"></script>\n  <script defer src="extension/newtab.js">')
  .replace('<title>GitPulse · GitHub','<title>GitPulse · 离线示例数据')
  .replace('</main>','  <small style="display:block;padding:8px;color:var(--muted);font-size:11px">离线预览 · 示例数据</small>\n  </main>')
  .replace('</head>','<style>@media(min-width:1181px) and (min-height:830px){body:not(.collapsed) main>small{position:fixed;bottom:6px;left:14px;z-index:4;pointer-events:none}}</style></head>');
writeFileSync('preview.html',html);
