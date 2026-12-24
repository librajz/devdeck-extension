import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

export function publishRelease({tag,sha,repo,version,files,run,replaceCurrent=false}) {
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
  const moved=ref && object?.sha!==sha;
  if (ref && (object?.type!=='commit' || moved && !replaceCurrent))
    throw Error('Existing tag points to different source');
  const release=optional(['release','view',tag,'--repo',repo,'--json','tagName,isDraft'],true);
  if (release) {
    if (!ref || release.tagName!==tag || release.isDraft) throw Error('Existing release requires review');
    if (replaceCurrent) {
      const latest=JSON.parse(run(['api','repos/'+repo+'/releases/latest']));
      const main=JSON.parse(run(['api','repos/'+repo+'/git/ref/heads/main']));
      if (latest.tag_name!==tag || latest.draft || latest.prerelease || main.object?.sha!==sha)
        throw Error('Only the current release from the current main source can be replaced');
      if (moved) {
        const current=JSON.parse(run(['api','repos/'+repo+'/git/ref/tags/'+tag]));
        if (current.object?.sha!==ref.object.sha) throw Error('Release tag changed during publication');
        const updated=JSON.parse(run(['api','repos/'+repo+'/git/refs/tags/'+tag,'--method','PATCH',
          '-f','sha='+sha,'-F','force=true']));
        if (updated.object?.sha!==sha) throw Error('Release tag update was not confirmed');
      }
    }
    run(['release','upload',tag,...files,'--repo',repo,'--clobber']);
    run(['release','edit',tag,'--repo',repo,'--latest',...(replaceCurrent?['--title','DevDeck '+tag,'--notes-file','CHANGELOG.md']:[])]);
    return {tag,reused:true};
  }
  run(['release','create',tag,...files,'--repo',repo,'--target',sha,'--title','DevDeck '+tag,
    '--latest','--notes-file','CHANGELOG.md']);
  return {tag,reused:false};
}

if (resolve(process.argv[1] || '')===fileURLToPath(import.meta.url)) {
  const version=JSON.parse(readFileSync('extension/manifest.json','utf8')).version;
  const files=['dist/gitpulse-extension-'+version+'.zip','dist/gitpulse-extension-'+version+'.zip.sha256'];
  if (files.some(file=>!existsSync(file))) throw Error('Build the package first');
  const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  if (sha!==process.env.GITHUB_SHA) throw Error('Checkout does not match the workflow source');
  const replaceCurrent=process.env.REPLACE_CURRENT==='true';
  if (replaceCurrent && process.env.GITHUB_REF!=='refs/heads/main') throw Error('Current release replacement requires main');
  const result=publishRelease({tag:process.env.RELEASE_TAG,sha,repo:process.env.GITHUB_REPOSITORY,version,files,
    replaceCurrent,
    run:args=>execFileSync('gh',args,{encoding:'utf8',stdio:['ignore','pipe','pipe']})});
  console.log(JSON.stringify(result));
}
