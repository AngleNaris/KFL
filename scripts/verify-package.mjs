import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const fileHash = p => digest(fs.readFileSync(p));
const manifestName = 'package-manifest.json';
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

export function inventory(dir, prefix = '') {
  assert(fs.lstatSync(dir).isDirectory(), 'No real directory: ' + dir);
  const entries = fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name), rel = prefix + entry.name;
    if (entry.isDirectory()) return inventory(file, rel + '/');
    assert(entry.isFile(), 'Payload links and special entries are not allowed: ' + rel);
    assert(!/[\\:\r\n]/.test(rel) && !rel.split('/').includes('.git'), 'Invalid archive path: ' + rel);
    assert(!/^(?:chrome|chromium|msedge|(?:chrome[-_])?headless[-_]shell)(?:\.exe)?$/i.test(entry.name),
      'Browser executable is not a package dependency: ' + rel);
    return [{ path: rel, size: fs.statSync(file).size, sha256: fileHash(file) }];
  });
  entries.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  assert.equal(new Set(entries.map(e=>e.path.toLowerCase())).size, entries.length, 'Case-colliding archive paths');
  return entries;
}

const layoutAt = root => read(path.join(root, 'package-layout.json'));
export function seal(root, build, builtAt) {
  const payload = path.join(root, 'payload');
  const layout = layoutAt(payload);
  const meta = { schemaVersion:1, kind:'skill', skillId:layout.skillId, catalogId:layout.catalogId,
    version:layout.version, platform:'windows-x64', ...build };
  const files = inventory(payload,'payload/');
  assert(!files.some(e=>e.path==='payload/'+manifestName), 'Payload already has a manifest');
  write(path.join(payload, manifestName), {...meta, files});
  const outerFiles = inventory(payload);
  const licensePath = outerFiles.find(file => /^(?:LICENSE|COPYING)(?:\.[^/]+)?$/i.test(file.path))?.path ?? '';
  write(path.join(root, manifestName), {
    ...meta, productId:layout.catalogId, productVersion:layout.version, packageId:'skill',
    packageVersion:layout.version, builtAt, licensePath, files:outerFiles
  });
}

function sameFiles(manifest, actual) {
  assert(Array.isArray(manifest.files), 'Manifest has no file list');
  const byPath = new Map(actual.map(row=>[row.path, row]));
  for(const file of manifest.files) {
    const expected = byPath.get(file.path);
    assert(expected, 'Missing, invalid or duplicate manifest path: ' + file.path);
    assert.equal(file.size, expected.size, 'File size mismatch: ' + file.path);
    assert.equal(file.sha256, expected.sha256, 'SHA-256 mismatch: ' + file.path);
    byPath.delete(file.path);
  }
  assert.equal(byPath.size,0,'Unlisted payload entries: ' + [...byPath.keys()].slice(0,10).join(', '));
}

export function verify(location, installed = false) {
  const payload = installed ? location : path.join(location,'payload');
  const layout = layoutAt(payload);
  for (const rel of ['SKILL.md','spec.json','callback.md','scripts/run.mjs','scripts/hooks.mjs','scripts/smoke-skill.mjs', ...layout.required]) {
    assert(fs.lstatSync(path.join(payload,rel)).isFile(),'Missing required runtime file: '+rel);
  }
  const inner = read(path.join(payload,manifestName));
  assert.equal(inner.schemaVersion,1);
  assert.equal(inner.kind,'skill');
  assert.equal(inner.skillId,layout.skillId);
  assert.equal(inner.catalogId,layout.catalogId);
  assert.equal(inner.version,layout.version);
  assert.equal(inner.platform,'windows-x64');
  assert.match(inner.buildCommit,/^[a-f0-9]{40}$/);
  assert.equal(typeof inner.buildDirty,'boolean');
  const actual = inventory(payload,'payload/');
  sameFiles(inner,actual.filter(e=>e.path!=='payload/'+manifestName));
  if (!installed) {
    assert.deepEqual(fs.readdirSync(location).sort(),[manifestName,'payload']);
    const outer = read(path.join(location,manifestName));
    const {files,productId,productVersion,packageId,packageVersion,builtAt,licensePath,...metadata}=outer;
    const {files:innerFiles,...innerMetadata}=inner;
    assert.deepEqual(metadata,innerMetadata);
    assert.equal(productId,layout.catalogId);
    assert.equal(productVersion,layout.version);
    assert.equal(packageId,'skill');
    assert.equal(packageVersion,layout.version);
    assert.equal(new Date(builtAt).toISOString(),builtAt,'Missing canonical manifest build timestamp');
    assert.equal(typeof licensePath,'string');
    if (licensePath) assert(actual.some(file=>file.path==='payload/'+licensePath),'Missing payload license');
    sameFiles({files},actual.map(file=>({...file,path:file.path.slice('payload/'.length)})));
  }
  return {skill:inner.skillId, buildCommit:inner.buildCommit, buildDirty:inner.buildDirty,
    files:actual.length, bytes:actual.reduce((n,row)=>n+row.size,0)};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, flag, ...extra]=process.argv.slice(2);
  assert(dir && !extra.length && (!flag || flag==='--installed'),
    'Usage: node scripts/verify-package.mjs <extracted ZIP root> [--installed]');
  console.log(JSON.stringify(verify(path.resolve(dir),flag==='--installed')));
}
