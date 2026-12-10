import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { seal, verify } from './verify-package.mjs';

const [operation, root, bundle, dirty, tag] = process.argv.slice(2);
const git = (...args) => execFileSync('git',['-C',root,...args],{encoding:'utf8',windowsHide:true,maxBuffer:8*1024*1024});
const layout=JSON.parse(fs.readFileSync(path.join(root,'package-layout.json'),'utf8'));
const commit=git('rev-parse','HEAD').trim();
const buildDirty=!!git('status','--porcelain');
if (buildDirty && dirty !== 'yes') throw Error('Commit the working tree first; -AllowDirty is only for local iteration.');
if (tag) {
  assert.equal(tag,'v'+layout.version,'Tag does not match package version');
  assert.equal(git('rev-parse','--verify','refs/tags/'+tag+'^{commit}').trim(),commit,'Tag does not point at the source commit');
}
if (operation==='stage') {
  const expression=new RegExp(layout.include);
  const sources=git('ls-files','-z').split('\0').filter(rel=>rel && expression.test(rel));
  assert(sources.includes('SKILL.md') && sources.includes('spec.json') && sources.includes('package-layout.json'),'Missing tracked skill sources');
  for (const rel of sources) {
    const file=path.join(root,rel), dest=path.join(bundle,'payload',rel);
    assert(fs.lstatSync(file).isFile(),'Refusing non-file tracked input: '+rel);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
  }
} else if (operation==='seal') {
  const declared=fs.readFileSync(path.join(bundle,'payload','SKILL.md'),'utf8').match(/^version:\s*["']?([^"'\r\n]+?)["']?\s*$/m)?.[1];
  assert.equal(declared,layout.version,'SKILL.md frontmatter and package version disagree');
  const spec = JSON.parse(fs.readFileSync(path.join(bundle,'payload','spec.json'),'utf8'));
  assert.equal(spec.version,layout.version,'spec.json and package version disagree');
  const readme = fs.readFileSync(path.join(bundle,'payload','README.md'),'utf8');
  assert(readme.split(/\r?\n/).includes('> Release version: '+String.fromCharCode(96)+layout.version+String.fromCharCode(96)),'README and package version disagree');
  const builtAt = new Date(git('show','-s','--format=%cI',commit).trim()).toISOString();
  seal(bundle,{buildCommit:commit,buildDirty},builtAt);
  console.log(JSON.stringify(verify(bundle)));
} else throw Error('Expected stage or seal');
