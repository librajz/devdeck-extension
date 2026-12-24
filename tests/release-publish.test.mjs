import test from 'node:test';
import assert from 'node:assert/strict';
import {publishRelease} from '../tools/publish-release.mjs';

const sha='a'.repeat(64);
const options={tag:'v5.0.0',sha,repo:'librajz/gitpulse-extension',version:'5.0.0',
  files:['dist/gitpulse-extension-5.0.0.zip','dist/gitpulse-extension-5.0.0.zip.sha256']};
const absent=()=>{throw {stderr:'HTTP 404: Not Found'};};
test('manual release creates a missing tag at the tested commit and uploads only build outputs',()=>{
  const calls=[];
  const result=publishRelease({...options,run:args=>{
    calls.push(args);
    if(args[0]==='api')return absent();
    if(args[1]==='view')throw {stderr:'release not found'};
    return '';
  }});
  assert.deepEqual(result,{tag:'v5.0.0',reused:false});
  const create=calls.at(-1);
  assert.deepEqual(create.slice(0,3),['release','create','v5.0.0']);
  assert.equal(create[create.indexOf('--target')+1],sha);
  assert.equal(create[create.indexOf('--repo')+1],options.repo);
  assert.deepEqual(create.slice(3,5),options.files);
  assert(create.includes('--latest'));
  assert.equal(create[create.indexOf('--notes-file')+1],'CHANGELOG.md');
});
test('a retry peels an annotated tag and reuses the same source without republishing drafts',()=>{
  const calls=[];
  const result=publishRelease({...options,run:args=>{
    calls.push(args);
    if(args[0]==='api')return JSON.stringify({object:args[1].includes('/git/ref/')?
      {type:'tag',sha:'b'.repeat(64)}:{type:'commit',sha}});
    if(args[1]==='view')return JSON.stringify({tagName:'v5.0.0',isDraft:false});
    return '';
  }});
  assert(result.reused);
  assert.equal(calls.filter(a=>a[1]==='create').length,0);
  assert.equal(calls.at(-2)[1],'upload');
  assert(calls.at(-2).includes('--clobber'));
  assert.deepEqual(calls.at(-1),['release','edit','v5.0.0','--repo',options.repo,'--latest']);
});
test('an existing tag on different code fails before publishing',()=>{
  let calls=0;
  assert.throws(()=>publishRelease({...options,run:()=>{calls++;return JSON.stringify({object:{type:'commit',sha:'b'.repeat(64)}});}}),
    /different source/);
  assert.equal(calls,1);
});
test('drafts, malformed tags and missing tag references cannot be overwritten',()=>{
  for(const ref of [null,{object:{type:'commit',sha}}]){
    assert.throws(()=>publishRelease({...options,run:args=>{
      if(args[0]==='api'){if(!ref)return absent();return JSON.stringify(ref);}
      return JSON.stringify({tagName:'v5.0.0',isDraft:true});
    }}),/requires review/);
  }
  for(const change of [{tag:'v5.1.0'},{sha:'invalid'},{repo:'https://other.test'},{files:[]}]){
    assert.throws(()=>publishRelease({...options,...change,run:()=>assert.fail('no network expected')}),/Invalid release inputs/);
  }
});
test('permission and network errors do not get mistaken for an absent tag',()=>{
  for(const stderr of ['HTTP 403: Forbidden','network unavailable']){
    assert.throws(()=>publishRelease({...options,run:()=>{throw Object.assign(Error('failed'),{stderr});}}),/failed/);
  }
});
test('unknown tag objects and invalid response bodies fail closed',()=>{
  assert.throws(()=>publishRelease({...options,run:()=>JSON.stringify({object:{type:'blob',sha}})}),/different source/);
  assert.throws(()=>publishRelease({...options,run:()=>'<html>bad response</html>'}),SyntaxError);
});
function currentRelease(overrides={}) {
  const calls=[],old='b'.repeat(64);
  const values={latest:{tag_name:options.tag,draft:false,prerelease:false},
    main:{object:{type:'commit',sha}},tag:{object:{type:'commit',sha:old}},...overrides};
  const run=args=>{
    calls.push(args);
    if(args[0]==='api'){
      const route=args[1];
      if(route.endsWith('/releases/latest'))return JSON.stringify(values.latest);
      if(route.endsWith('/heads/main'))return JSON.stringify(values.main);
      if(route.includes('/git/refs/tags/'))return JSON.stringify({object:{type:'commit',sha}});
      return JSON.stringify(calls.length===1?{object:{type:'commit',sha:old}}:values.tag);
    }
    if(args[1]==='view')return JSON.stringify({tagName:options.tag,isDraft:false});
    return '';
  };
  return {run,calls};
}
test('explicit current-release replacement moves only its checked tag and overwrites the existing assets',()=>{
  const h=currentRelease();
  const result=publishRelease({...options,replaceCurrent:true,run:h.run});
  assert(result.reused);
  const patch=h.calls.find(a=>a.includes('PATCH'));
  assert.deepEqual(patch.slice(-4),['-f','sha='+sha,'-F','force=true']);
  assert(h.calls.some(a=>a[1]==='upload' && a.includes('--clobber')));
  assert(h.calls.at(-1).includes('--notes-file'));
  assert(h.calls.at(-1).includes('DevDeck v5.0.0'));
  assert(!h.calls.some(a=>a[1]==='create'));
});
test('current-release replacement rejects other releases, drafts, a newer main and a changed tag before any write',()=>{
  for(const override of [{latest:{tag_name:'v9.0.0'}},{latest:{tag_name:options.tag,draft:true}},
    {latest:{tag_name:options.tag,prerelease:true}}, {main:{object:{sha:'c'.repeat(64)}}},
    {tag:{object:{type:'commit',sha:'c'.repeat(64)}}}]){
    const h=currentRelease(override);
    assert.throws(()=>publishRelease({...options,replaceCurrent:true,run:h.run}),/current release|tag changed/);
    assert(!h.calls.some(a=>a.includes('PATCH') || a[1]==='upload' || a[1]==='edit'));
  }
});
