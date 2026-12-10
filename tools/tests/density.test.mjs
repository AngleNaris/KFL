import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodePng, normalize, canny, contourMask, congestion, referenceBand, measurePixels, MAX_SOURCE_PIXELS,
} from '../lib/density-pixels.mjs';
import { classifyDensity, compareDensity, unionArea } from '../lib/density.mjs';
import { densityBaselinePath, mergeDensity, validateDensity } from '../lib/manifest.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixtures = path.join(root, 'tools/tests/fixtures/density');
const sha = data => createHash('sha256').update(data).digest('hex');

function chunk(type, payload = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(payload.length + 12);
  bytes.writeUInt32BE(payload.length);
  bytes.write(type, 4);
  payload.copy(bytes, 8);
  let crc = 0xffffffff;
  for (const b of bytes.subarray(4, -4)) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  bytes.writeUInt32BE((crc ^ 0xffffffff) >>> 0, bytes.length - 4);
  return bytes;
}
function png(w, h, fn, { mode = 0, interlace = 0, filter = false, oversizedPayload = false } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = mode;
  ihdr[12] = interlace;
  const bpp = [1, 0, 3, 0, 2, 0, 4][mode];
  const raw = Buffer.alloc(w * h > MAX_SOURCE_PIXELS ? 0 : (1 + w * bpp) * h + Number(oversizedPayload));
  const rows = [];
  for (let y = 0, i = 0; y < h && raw.length; y++) {
    const row = Buffer.from(Array.from({ length: w }, (_, x) => fn(x, y)).flat());
    const s = filter ? y % 5 : 0;
    raw[i++] = s;
    for (let x = 0; x < row.length; x++) {
      const a = row[x - bpp] ?? 0, b = rows[y - 1]?.[x] ?? 0, c = rows[y - 1]?.[x - bpp] ?? 0;
      const ds = [a, b, c].map(v => Math.abs(a + b - c - v));
      const predicted = [0, a, b, (a + b) >> 1, [a, b, c][ds.indexOf(Math.min(...ds))]][s];
      raw[i++] = row[x] - predicted;
    }
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND')]);
}

const flat = png(24, 24, () => 90);
const disk = (p, data) => fs.writeFileSync(p, JSON.stringify(data));
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const unmeasured = { basis: 'notMeasured', reason: 'oversize', sourcePx: [3000, 1600] };
const makeDensity = (x = {}) => ({
  pageType: 'workbench', bezelContour: false, product: 'test-product', fixture: 'fixture-v1',
  regions: { content: ['main'] }, contentUnits: ['p'], keyTasks: [], ...x,
});
const makeRow = () => ({ component: 'app', state: 'home', theme: null, viewport: { width: 720, height: 480 },
  geometry: 'rounded', screenshot: { sha256: sha(flat) }, probes: {} });
const dom = () => ({
  coverage: { complete: true, scannedElements: 10, uncoveredSurfaces: [] },
  regions: { content: [{ r: [0, 0, 660, 480], selectors: ['main'] }], chrome: [], overlay: [] },
  units: [[30, 40, 600, 400]], choices: 0, blockCount: 2, keyTasks: [], modalShare: 0, scroll: { x: 0, y: 0 }, viewport: [720, 480],
});
function model({ pixels = measurePixels(flat), density = makeDensity(), row = makeRow(), state = {}, ...rest } = {}) {
  return classifyDensity({ density, dom: dom(), pixels, row,
    state: { scopeSelector: null, densityRoute: './index.html', adoptedRules: [], ...state },
    extras: { surfaceComplete: true, 'action-hierarchyComplete': true }, scrollStamp: { x: 0, y: 0 }, scrollMismatch: false, ...rest });
}

function scratch(t) {
  const base = fs.realpathSync(os.tmpdir());
  const p = fs.mkdtempSync(path.join(base, 'kfl-density-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(p)), base);
    fs.rmSync(p, { recursive: true, force: true });
  });
  return p;
}
function run(file, ...args) {
  const r = spawnSync(process.execPath, [path.join(root, file), ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 60_000,
  });
  assert.ifError(r.error);
  assert(r.stdout, r.stderr);
  return { code: r.status, data: JSON.parse(r.stdout) };
}
function audit(manifest, out, ...args) {
  return run('tools/audit.mjs', '--manifest', manifest, '--output-root', out, ...args);
}
function fixture(t, name = 'dense-good.html', edits = {}) {
  const dir = scratch(t);
  fs.copyFileSync(path.join(fixtures, name), path.join(dir, name));
  const state = { name: 'initial', kind: 'initial', route: name, assertions: [{ type: 'visible', selector: 'h1' }], screenshot: 'initial.png', ...edits };
  const out = path.join(dir, 'out'), manifest = path.join(dir, 'manifest.json');
  const doc = { viewport: { width: 1280, height: 900 }, components: [{ name: 'test', states: [state] }] };
  disk(manifest, doc);
  return { dir, out, manifest, doc, state };
}

test('PNG gray/RGB/gray-alpha/RGBA filters, transparency, malformed and bounded inflate', () => {
  for (const [mode, channels] of [[0,1],[2,3],[4,2],[6,4]]) {
    const sample = (x, y) => Array.from({ length: channels }, (_, c) => x * 17 + y + c * 13);
    const d = decodePng(png(8, 5, sample, { mode, filter: true }));
    assert.deepEqual([...d.sample], Array.from({ length: 40 }, (_, i) => sample(i % 8, i / 8 | 0)).flat());
  }
  const rgba = decodePng(png(2, 1, x => [22, 44, 66, x ? 255 : 0], { mode: 6 }));
  assert.deepEqual([...normalize(rgba, 2).rgb], [255,255,255,22,44,66]);
  assert.equal(normalize(rgba, 2).alphaCompositedShare, 0.5);
  assert.equal(decodePng(png(4, 4, () => 4, { interlace: 1 })).reason, 'interlaced');
  assert.equal(decodePng(png(4, 4, () => 4, { oversizedPayload: true })).reason, 'invalid-png-data');
  const bad = Buffer.from(flat);
  bad.writeUInt32BE(0xffffffff, 8);
  assert.equal(decodePng(bad).reason, 'invalid-png');
  assert.equal(decodePng(flat.subarray(0, -3)).reason, 'invalid-png');
});

test('deterministic resize and edge-weighted tiles preserve actual dimensions and thresholds', () => {
  const bytes = png(299, 182, (x, y) => 20 + 4 * (x % 21) + (y % 50));
  const a = measurePixels(bytes);
  assert.deepEqual(a, measurePixels(bytes));
  assert.deepEqual(a.sourcePx, [299, 182]);
  assert.deepEqual(a.normalizedPx, [720, 438]);
  assert.equal(a.uniformBand, 'sd<=5&cd<=3%');
  const base = decodePng(bytes);
  assert.notEqual(sha(normalize(base, 384).rgb), sha(normalize(base, 640).rgb));
  assert.equal(measurePixels(flat).uniformShare, 1);
});

test('m6 contour detection is column-major and greedy, with strict channel difference', () => {
  const samples = [0, 100, 0, 0, 0, 0, 0, 0, 0];
  const rgb = Uint8Array.from(samples.flatMap(x => [0, x, 0]));
  assert.deepEqual([...contourMask(rgb, 3, 3)], [1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual([...contourMask(Uint8Array.of(0,0,0,50,50,50), 2, 1)], [0,0]);
  // The same contrasting pixel on a diagonal does not connect to the origin.
  const diagonal = Uint8Array.of(0,0,0,0,0,0,0,0,0,0,51,0);
  assert.equal(contourMask(diagonal, 2, 2)[0], 0);
});

test('m6 requires all four windows, respects exactly 20px, and tests the bezel switch', () => {
  const w = 61, mask = new Uint8Array(w * w), set = (x,y) => { mask[y*w+x] = 1; };
  assert.equal(congestion(mask, w, w), 0);
  set(30,30); set(10,30); set(50,30); set(30,10); set(30,50);
  assert.equal(congestion(mask,w,w), 1/5);
  mask[30*w + 50] = 0;
  set(51,30);
  assert.equal(congestion(mask,w,w), 0);
  mask.fill(0);
  set(0,0); set(8,0); set(0,8);
  assert.equal(congestion(mask,w,w,false), 0);
  assert.equal(congestion(mask,w,w,true), 1/3);
  assert.equal(measurePixels(flat).contourCongestionBand, null);
  assert.equal(measurePixels(flat,{bezelContour:true}).contourCongestionBand, 'good');
});

test('KFL Canny blurs fine noise, thins edges and honors the desktop thresholds', () => {
  const w = 120, h = 80;
  const stripes = a => Uint8Array.from({ length: w*h }, (_, i) => Math.round(110 + a*Math.sin(2*Math.PI*(i%w)/16)));
  const n = m => m.reduce((a,b)=>a+b,0);
  assert(n(canny(stripes(40),w,h)) >= 900 && n(canny(stripes(40),w,h)) <= 1300);
  assert.equal(n(canny(stripes(27),w,h)), 0);
  assert(n(canny(stripes(27),w,h,50,50)) >= 900);
  const checker = Uint8Array.from({ length: w*h }, (_, i) => ((i%w + Math.floor(i/w)) % 2) * 255);
  assert.equal(n(canny(checker,w,h)), 0);
});

test('AIM published reference edges use four decimals, with no gaps', () => {
  for (const [metric, points] of [['m4',[0.0296,0.0297,0.0494,0.0495]],['m6',[0.6033,0.6034,0.7112,0.7113]]]) {
    assert.deepEqual(points.map(p => referenceBand(p, metric)), ['good','fair','fair','bad']);
    assert.equal(referenceBand((points[0]+points[1])/2-0.000001,metric), 'good');
  }
});

test('rectangular area uses union, not sum or bounding box', () => {
  assert.equal(unionArea([[0,0,10,10],[5,5,15,15],[5,5,15,15]]), 175);
  assert.equal(unionArea([[0,0,10,10],[10,0,20,10]]), 200);
  assert.equal(unionArea([]), 0);
});

test('density does not emit a composite score at any depth', () => {
  function inspectKeys(x) {
    for (const [k, v] of Object.entries(x ?? {})) {
      assert.doesNotMatch(k, /score|^composite/i);
      if (v && typeof v === 'object') inspectKeys(v);
    }
  }
  inspectKeys(model());
});

test('pure numeric regression and oversize never trigger required, even when adopted by name', () => {
  const first = model();
  const worse = { ...measurePixels(flat), contourDensity: 0.8, contourDensityBand: 'bad', contourCongestion: 0.9, hotP90: 0.9 };
  const diff = model({ pixels: worse, baseline: { states: [{ probes: { density: first } }] },
    state: { adoptedRules: ['DEN-6','DEN-2','density-crowding-regression'] } });
  // Adoption is part of the contract. A matched run still cannot promote the numbers.
  assert.equal(diff.comparability, 'directional');
  const paired = model({ pixels: worse, baseline: { states: [{ probes: { density: first } }] } });
  assert(paired.advisories.some(f => f.check === 'density-crowding-regression'));
  assert.deepEqual(paired.violations, []);
  assert.deepEqual(model({ pixels: unmeasured }).violations, []);
  assert(model({ pixels: unmeasured, density: makeDensity({ claim: 'pass' }) }).violations.some(f => f.ruleId === 'DEN-5b'));
});

test('real pixel transformations trigger separate review hints against the same DOM', () => {
  const w = 720, h = 480;
  const pattern = (x,y) => x > 56 && x < 664 && y > 35 && y < 445 && (x % 22 < 8) ? 208 : (y % 60 < 8 ? 24 : 60);
  const bright = png(w,h,pattern), baseline = model({ pixels: measurePixels(bright) });
  const pad = png(w,h,(x,y) => x < 100 || x >= 620 || y < 67 || y >= 413 ? 60 : pattern(Math.floor((x-100)/0.72),Math.floor((y-67)/0.72)));
  const dim = png(w,h,(x,y) => pattern(x,y) >> 1);
  let seed = 31841;
  const noise = png(w,h,(x,y) => {
    seed = (Math.imul(1664525,seed)+1013904223) >>> 0;
    return pattern(x,y) + seed % 37 - 18;
  });
  for (const [bytes, check] of [[pad,'density-padding-inflation'],[dim,'density-contrast-suppression'],[noise,'density-noise-injection']]) {
    const row = makeRow();
    row.screenshot.sha256 = sha(bytes);
    const current = model({ pixels: measurePixels(bytes), row });
    const d = compareDensity(baseline, current);
    assert.equal(d.comparability,'comparable');
    assert.deepEqual(current.axes.content, baseline.axes.content);
    assert(d.review.some(f => f.check === check), JSON.stringify(d));
    assert.deepEqual(current.violations,[]);
    assert.equal(compareDensity(baseline, { ...current, evidence: { ...current.evidence, captureKey: 'other' } }).comparability, 'directional');
  }
});

test('source cap is enforced before decompress, and policy may only lower it', () => {
  assert.equal(decodePng(png(2001,2000,()=>0)).reason, 'oversize');
  assert.equal(decodePng(flat, 575).reason, 'oversize');
  assert.equal(decodePng(flat, 576).basis, 'measured');
  assert.throws(() => validateDensity({ maxPixels: MAX_SOURCE_PIXELS+1 },'density',MAX_SOURCE_PIXELS), /maxPixels/);
});

test('compaction requires reduction context and real adopted floor/target evidence', () => {
  const typeHit = { element: '#tiny', detail: '8px under the 10px reference' };
  const extras = { surfaceComplete: true, 'action-hierarchyComplete': true, typeHits: [typeHit], adoptedTypeHits: [typeHit],
    targetStats: { count: 1, under24: 0, under44: 1, under48: 1, failures: { under24: [], under48: ['#tiny'] } } };
  const state = { adoptedRules: ['TYP-1','DEN-4b-48'] };
  assert.deepEqual(model({ extras, state }).violations, []);
  const opts = { extras, state, density: makeDensity({intent:'reduce'}) };
  assert.deepEqual(model(opts).violations.map(f=>f.ruleId), ['DEN-4a','DEN-4b']);
  assert.deepEqual(model({ ...opts, state:{ adoptedRules:[] }, extras:{ ...extras, adoptedTypeHits:[] } }).violations, []);
});

test('manifest density opt-in inheritance, field validation and local baseline boundaries', t => {
  const d = scratch(t);
  fs.mkdirSync(path.join(d,'base'));
  const p = path.join(d,'base','snapshot.json');
  disk(p,{schemaVersion:2,states:[]});
  assert.equal(densityBaselinePath(d,'base/snapshot.json'),p);
  for (const name of ['../snapshot.json','/snapshot.json','https://example.org/r','base/snapshot.json:stream']) {
    assert.throws(() => densityBaselinePath(d,name), /relative/);
  }
  const link = path.join(d,'alias');
  fs.symlinkSync(path.join(d,'base'),link,process.platform==='win32'?'junction':'dir');
  assert.throws(() => densityBaselinePath(d,'alias/snapshot.json'), /symlink/);
  assert.equal(mergeDensity({pageType:'editor'}, false),false);
  assert.deepEqual(mergeDensity({regions:{content:['main']}},{regions:{chrome:['header']}}), {regions:{content:['main'],chrome:['header']}});
  for (const bad of [{claim:'success'},{regions:{content:'main'}},{keyTasks:[{name:' ',selector:'b'}]},{review:{deltaScale:0}}]) {
    assert.throws(() => validateDensity(bad, 'density', MAX_SOURCE_PIXELS), /invalid/);
  }
});

test('slop sentinel fails DEN-5a and compaction, while its pixel-only density run stays nonblocking', t => {
  const dir = scratch(t);
  const r = audit(path.join(fixtures,'slop.manifest.json'),dir);
  assert.equal(r.code,1,JSON.stringify(r.data));
  const [declared, pixelOnly] = r.data.states;
  const p = declared.probes.density;
  assert.equal(p.exitCode,1);
  assert(p.violations.some(f => f.check==='density-hidden-content' && f.ruleId==='DEN-5a'));
  assert(p.violations.some(f => f.check==='density-compacted-target'));
  assert(p.review.some(f => f.check==='density-claim-unverified'));
  assert.equal(p.evidence.screenshotSha256,declared.screenshot.sha256);
  assert.equal(p.evidence.screenshotSha256,sha(fs.readFileSync(declared.screenshot.path)));
  assert(p.axes.content.contentShare < 0.15);
  assert(p.axes.load.contrastProxy.lRange < 70);
  assert.equal(pixelOnly.probes.density.axes.content.basis,'notApplicable');
  assert.equal(pixelOnly.probes.density.exitCode,0);
});

test('dense-good sentinel high band and advisory adoption never block row or report', t => {
  const { manifest,out,doc,state } = fixture(t,'dense-good.html',{ name:'exported',kind:'interaction',
    actions:[{type:'click',selector:'#export'}], assertions:[{type:'text',selector:'#status',equals:'Mix exported'}],
    density:makeDensity({ regions:{content:['#tracks','#inspector'],chrome:['header']},contentUnits:['[data-kfl-unit]'],
      keyTasks:[{name:'Export',selector:'#export'}], intent:'reduce', bezelContour:true }),
  });
  doc.adoptedRules = ['DEN-1','DEN-2','DEN-3','DEN-6','density-working-range','DEN-4b-48'];
  disk(manifest, doc);
  const a = audit(manifest,out);
  assert.equal(a.code,0,JSON.stringify(a.data));
  const row = a.data.states[0], p = row.probes.density;
  assert.equal(row.exitCode,0);
  assert.equal(p.exitCode,0);
  assert.equal(p.basis,'measured');
  assert.equal(p.axes.load.under48,0);
  assert.equal(p.keyTasks[0].hitOk,true);
  assert([p.axes.crowding.contourDensityBand,p.axes.crowding.contourCongestionBand].some(x=>x==='bad'||x==='fair'),JSON.stringify(p.axes.crowding));
  assert(p.advisories.some(f => f.check==='density-working-range'));
  // Disable only density and use the same reached state; other five probe payloads must be identical.
  state.density = false;
  disk(manifest,doc);
  const b = audit(manifest,out,'--allow-overwrite');
  assert.equal(b.code,0);
  assert(!Object.hasOwn(b.data.states[0].probes,'density'));
  const { density: _density, ...legacy } = row.probes;
  assert.deepEqual(legacy,b.data.states[0].probes);
  const schema = read(path.join(root,'references/audit-report.schema.json'));
  assert(schema.properties.states.items.properties.probes.propertyNames.enum.includes('density'));
});

test('actual baseline detects pure numeric dimming without blocking and requires review in KFL receipts', t => {
  const { dir,out,manifest,doc,state } = fixture(t,'dense-good.html',{
    density:makeDensity({regions:{content:['#tracks','#inspector'],chrome:['header']},contentUnits:['[data-kfl-unit]'],
      keyTasks:[{name:'Export',selector:'#export'}]}),
  });
  doc.adoptedRules = ['DEN-6','density-contrast-suppression'];
  disk(manifest,doc);
  const first = audit(manifest,out);
  assert.equal(first.code,0,JSON.stringify(first.data));
  const prior = path.join(dir,'baseline.json');
  disk(prior,first.data);
  state.density.baseline = 'baseline.json';
  disk(manifest,doc);
  const same = audit(manifest,out,'--allow-overwrite');
  assert.equal(same.data.states[0].probes.density.comparability,'comparable');
  fs.appendFileSync(path.join(dir,'dense-good.html'),'<style>html{filter:brightness(.35)}</style>');
  const runDir = path.join(dir,'run'), input = path.join(dir,'input.json'), receipt = path.join(dir,'receipt.json');
  disk(input,{ mode:'audit',goal:'Verify signal desk and disposition the density claim',artifact:manifest });
  const cmd = (...args) => run('scripts/run.mjs',...args);
  assert.equal(cmd('start',runDir,input).code,0);
  assert.equal(cmd('step',runDir,'inspect').code,0);
  const validation = cmd('step',runDir,'validate');
  assert.equal(validation.code,0,JSON.stringify(validation.data));
  const report = read(path.join(runDir,'report.json')).result.states[0].probes.density;
  assert.equal(report.comparability,'comparable');
  assert.equal(report.exitCode,0);
  const req = cmd('finish',runDir).data;
  assert(Object.values(req.gates).every(g=>g.current));
  assert(req.evidence.source_densityBaseline0.version);
  const den = req.questions.find(q => q.id.startsWith('density-'));
  assert(req.questions.some(q => q.prompt.includes('density-contrast-suppression')));
  const answers = Object.fromEntries(req.questions.filter(q=>q!==den).map(q=>[q.id,{observation:'Protocol fixture inspected',evidence:q.evidence}]));
  disk(receipt,{requestId:req.requestId,decision:'pass',answers});
  assert.notEqual(cmd('reply',runDir,receipt).code,0);
  answers[den.id] = {observation:'The fixture was dimmed deliberately. Do not claim a density improvement from this pair.',evidence:den.evidence};
  disk(receipt,{requestId:req.requestId,decision:'pass',answers});
  assert.equal(cmd('reply',runDir,receipt).data.state,'complete');
  fs.appendFileSync(prior,'\n');
  assert.equal(cmd('status',runDir).data.state,'working');
});

test('DOM partial coverage, explicit false claim, CSS clipping and viewport-only capture', t => {
  const { dir,out,manifest } = fixture(t,'dense-good.html',{
    density:makeDensity({regions:{content:['main'],chrome:['header']},contentUnits:['.unit'],keyTasks:[],claim:'pass'}),
  });
  fs.writeFileSync(path.join(dir,'dense-good.html'),`<!doctype html><style>
    body{margin:0} main{height:200px;width:200px;overflow:hidden} .unit{height:100px;width:150px;margin-left:150px}
    header{height:50px} canvas{width:20px;height:20px}
    </style><header><h1>Scene</h1></header><main><div class=unit></div><canvas></canvas></main>`);
  const r = audit(manifest,out);
  assert.equal(r.code,1,JSON.stringify(r.data));
  const p = r.data.states[0].probes.density;
  assert.equal(p.basis,'partial');
  assert.equal(p.axes.content.basis,'partial');
  assert.equal(p.axes.content.unitCoverage,5000/(1280*900));
  assert(p.coverage.uncoveredSurfaces.some(s=>s.kind==='canvas'));
  assert(p.violations.some(f=>f.ruleId==='DEN-5b'));
});

test('standalone opt-in produces only density; lowered cap and undeclared regions remain honest', t => {
  const dir = scratch(t);
  const first = run('tools/audit.mjs','--html',path.join(fixtures,'dense-good.html'),'--probe','density','--output-root',dir,
    '--width','1440','--height','900','--density-max-pixels','1000000');
  assert.equal(first.code,0,JSON.stringify(first.data));
  const row = first.data.states[0];
  assert.deepEqual(Object.keys(row.probes), ['density']);
  assert.equal(row.probes.density.axes.crowding.reason,'oversize');
  assert.equal(row.probes.density.axes.content.basis,'notApplicable');
  assert.equal(row.probes.density.evidence.screenshotSha256, sha(fs.readFileSync(row.screenshot.path)));
  assert.equal(row.exitCode,0);
  assert.equal(first.data.exitCode,0);
});
