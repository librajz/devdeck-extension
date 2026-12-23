import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export function publishRelease({tag,sha,repo,version,files,run}) {
  if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version) || tag!=='v'+version ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha) || !/^[\w-]+\/[\w.-]+$/.test(repo) ||
      !Array.isArray(files) || files.length!==2 || files[0]!=='dist/gitpulse-extension-'+version+'.zip' ||
      files[1]!==files[0]+'.sha256')
    throw Error('Invalid release inputs');
  function optional(args,release=false) {
    try {return JSON.parse(run(args));}
    catch(error) {
      const message=String(error.stderr || '');
      if (message.includes('HTTP 404') || release && /release not found/i.test(message)) return null;
      throw error;
    }
  }
  let ref=optional(['api','repos/'+repo+'/git/ref/tags/'+tag]);
  let object=ref?.object;
  for(let depth=0;object?.type==='tag' && depth<4;depth++)
    object=JSON.parse(run(['api','repos/'+repo+'/git/tags/'+object.sha])).object;
  if (ref && (object?.type!=='commit' || object.sha!==sha))
    throw Error('Existing tag points to different source');
  const release=optional(['release','view',tag,'--repo',repo,'--json','tagName,isDraft'],true);
  if (release) {
    if (!ref || release.tagName!==tag || release.isDraft) throw Error('Existing release requires review');
    run(['release','upload',tag,...files,'--repo',repo,'--clobber']);
    run(['release','edit',tag,'--repo',repo,'--latest']);
    return {tag,reused:true};
  }
  run(['release','create',tag,...files,'--repo',repo,'--target',sha,'--title','GitPulse '+tag,
    '--latest','--notes-file','CHANGELOG.md']);
  return {tag,reused:false};
}

if (resolve(process.argv[1] || '')===fileURLToPath(import.meta.url)) {
  const version=JSON.parse(readFileSync('extension/manifest.json','utf8')).version;
  const files=['dist/gitpulse-extension-'+version+'.zip','dist/gitpulse-extension-'+version+'.zip.sha256'];
  if (files.some(file=>!existsSync(file))) throw Error('Build the package first');
  const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  if (sha!==process.env.GITHUB_SHA) throw Error('Checkout does not match the workflow source');
  const result=publishRelease({tag:process.env.RELEASE_TAG,sha,repo:process.env.GITHUB_REPOSITORY,version,files,
    run:args=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']})});
  console.log(JSON.stringify(result));
}
