import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { advisorySummary, interactionMatrix } from '../lib/audit-evidence.mjs';
import { auditSchema } from '../lib/audit-contract.mjs';
import { MAX_SOURCE_PIXELS } from '../lib/density-pixels.mjs';
import { compareDensity } from '../lib/density.mjs';

const cli = fileURLToPath(new URL('../audit.mjs', import.meta.url));
const fixture = name => fileURLToPath(new URL('./fixtures/blind-audit/' + name, import.meta.url));
function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 55000, windowsHide: true });
  assert.ifError(result.error);
  try { return { ...result, report: JSON.parse(result.stdout) }; }
  catch { assert.fail(result.stderr || result.stdout); }
}
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-blind-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const json = (name, data) => {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(data));
    return file;
  };
  return { dir, json };
}
const visible = selector => ({ type: 'visible', selector });

test('surface: native WebKit parts, accent fallback and a painted select trigger do not imply a painted picker', () => {
  const audit = file => run('--html', fixture(file), '--probe', 'surface');
  const bad = audit('slop.html');
  assert.equal(bad.status, 0, bad.stderr);
  const adv = bad.report.states[0].probes.surface.advisories;
  const native = adv.filter(a => a.check === 'native-control-appearance');
  assert.equal(native.length, 8, JSON.stringify(native));
  for (const part of ['search-cancel-button', 'inner-spin-button', 'calendar-picker-indicator', 'file-selector-button']) {
    assert(native.some(f => f.detail.includes(part)), part);
  }
  assert(adv.some(f => f.check === 'native-accent-fallback'));
  assert(adv.some(f => f.check === 'native-select-popup' && /only restyles the trigger/.test(f.detail)));
  assert.equal(run('--html', fixture('slop.html'), '--probe', 'surface', '--adopt-rules', 'native-select-popup').status, 1);
  const good = audit('clean.html').report.states[0].probes.surface;
  assert(!good.advisories.some(f => f.ruleId === 'RAD-4'), JSON.stringify(good.advisories));
});

test('surface: shared radii, 1–4px row drift, fieldset insets, literal SVG paint and selected-state divergence', () => {
  const bad = run('--html', fixture('slop.html'), '--probe', 'surface').report.states[0].probes.surface.advisories;
  const find = check => bad.find(f => f.check === check);
  assert.match(find('radius-family-mismatch').detail, /family radius token/);
  assert.equal(find('row-control-height-drift').measured.deltaPx, 4);
  assert.deepEqual(bad.find(f => f.check === 'container-left-edge-drift' && f.element === 'main#panel').measured.offsetsPx, [0, 12, 16]);
  assert.deepEqual(find('hardcoded-component-color').measured.colors, ['#f75141']);
  assert.equal(find('selected-state-inconsistent').measured.variants.length, 2);
  const good = run('--html', fixture('clean.html'), '--probe', 'surface').report.states[0].probes.surface.advisories;
  for (const f of good) assert(!['RAD-5', 'ALN-12', 'COL-1', 'REU-9'].includes(f.ruleId), JSON.stringify(f));
});

test('overlay bounds are checked before hit clipping, even in a portal outside scope; normal scrolling still passes', () => {
  const audit = file => run('--html', fixture(file), '--probe', 'overflow-occlusion', '--scope', '#panel');
  const bad = audit('slop.html');
  assert.equal(bad.status, 1, bad.stderr);
  const hits = bad.report.states[0].probes['overflow-occlusion'].violations.filter(f => f.check === 'overlay-viewport-overflow');
  assert.equal(hits.find(f => f.element === '#popup').measured.bounds.bottom, 904);
  assert.deepEqual(hits.find(f => f.element === '#popup').measured.overflowPx, { bottom: 4 });
  assert(hits.find(f => f.element === '#portal').measured.overflowPx.right >= 70);
  const good = audit('clean.html');
  assert.equal(good.status, 0, good.stdout);
});

test('single selected tabs are compared across manifest states, not across themes or quick-run omissions', t => {
  const { dir, json } = scratch(t);
  writeFileSync(join(dir, 'page.html'), `<!doctype html><style>
    button{height:32px} button:focus-visible{outline:none;background:#cdf}
    [role=tab][aria-selected=true]{background:#257;color:white}
    #b[aria-selected=true]{background:#fde;color:black}
    </style><div role="tablist"><button id="a" role="tab" aria-selected="true">A</button>
    <button id="b" role="tab" aria-selected="false">B</button></div>
    <button id="switch">Change selected tab</button>
    <script>document.querySelector('#switch').onclick=()=> {
      document.querySelector('#a').setAttribute('aria-selected','false');
      document.querySelector('#b').setAttribute('aria-selected','true');
    }</script>`);
  const states = [
    { name: 'first', route: 'page.html', assertions: [visible('#a[aria-selected=true]')] },
    { name: 'second', route: 'page.html', actions: [{ type: 'click', selector: '#switch' }],
      assertions: [visible('#b[aria-selected=true]')], adoptedRules: ['selected-state-inconsistent'] },
    { name: 'dark', theme: 'dark', route: 'page.html', assertions: [visible('#a[aria-selected=true]')] },
  ];
  const m = json('manifest.json', { components: [{ name: 'Tabs', states }] });
  const result = run('--manifest', m);
  assert.equal(result.status, 1, result.stdout);
  const [first, second, dark] = result.report.states.map(r => r.probes.surface);
  const same = f => f.check === 'selected-state-inconsistent';
  assert(first.advisories.some(same));
  const hit = second.violations.find(same);
  assert.deepEqual(hit.measured.variants.map(v => v.state), ['first', 'second']);
  assert(![...dark.violations, ...dark.advisories].some(same));
  assert.equal(run('--manifest', m, '--only-state', 'second').status, 0);
});

test('manifest schema prints without launching Chromium and describes actions/density validation', t => {
  const { json } = scratch(t);
  const printed = run('--print-schema');
  assert.equal(printed.status, 0, printed.stderr);
  assert.deepEqual(printed.report, auditSchema(MAX_SOURCE_PIXELS));
  assert.equal(printed.report.$defs.densitySettings.properties.maxPixels.maximum, MAX_SOURCE_PIXELS);
  const focus = printed.report.$defs.action.oneOf.find(x => x.properties.type.const === 'focus');
  assert.deepEqual(focus.required, ['type', 'selector']);
  const m = json('invalid.json', { components: [{ name: 'Inputs', states: [{
    name: 'Focus', route: 'missing.html', actions: [{ type: 'focus' }], assertions: [visible('body')],
  }] }] });
  assert.match(run('--manifest', m).report.diagnostic.message, /focus needs valid selector/);
});

test('--only-state resolves base, expanded and qualified names without touching unselected captures', t => {
  const { dir, json } = scratch(t);
  writeFileSync(join(dir, 'page.html'), '<h1>Layout check</h1>');
  writeFileSync(join(dir, 'already.png'), 'keep');
  const state = { name: 'view', route: 'page.html', assertions: [visible('h1')],
    themes: ['light', 'dark'], screenshot: 'view-{theme}.png' };
  const m = json('manifest.json', { components: [
    { name: 'One', states: [state, { ...state, name: 'skip', route: 'missing.html', screenshot: 'already.png' }] },
    { name: 'Two', states: [{ ...state, themes: ['light'], screenshot: 'other.png' }] },
  ] });
  const hit = run('--manifest', m, '--only-state', 'One/view@1280x900-dark');
  assert.equal(hit.status, 0, hit.stdout);
  assert.deepEqual(hit.report.states.map(r => r.state), ['view@1280x900-dark']);
  for (const file of ['view-light.png', 'other.png']) assert(!existsSync(join(dir, file)));
  const expanded = run('--manifest', m, '--only-state', 'One/view', '--allow-overwrite');
  assert.equal(expanded.status, 0, expanded.stdout);
  assert.equal(expanded.report.states.length, 2);
  assert.match(run('--manifest', m, '--only-state', 'view', '--allow-overwrite').report.diagnostic.message, /Ambiguous/);
  assert.match(run('--manifest', m, '--only-state', 'missing').report.diagnostic.message, /No state matched/);
});

test('coverage credits explicit actions and actual populated screenshots, never an empty or offscreen capture', t => {
  const { dir, json } = scratch(t);
  writeFileSync(join(dir, 'page.html'), `<!doctype html><style>
    button,input { height: 32px } :focus { outline:none } #off { display:block; margin-top: 1000px }
    </style><button id="hover"><span>Hover</span></button><button id="click">Click</button>
    <input id="query" aria-label="Query"><input id="empty" aria-label="Empty"><button id="never">Never</button>
    <input id="off" aria-label="Offscreen" value="not in frame"><input type="hidden" value="secret">`);
  const state = { route: 'page.html', assertions: [visible('#query')] };
  const m = json('manifest.json', { components: [{ name: 'Evidence', states: [
    { ...state, name: 'initial', screenshot: 'initial.png' },
    { ...state, name: 'no-shot', actions: [{ type: 'fill', selector: '#empty', value: 'no png' }] },
    { ...state, name: 'actions', screenshot: 'actions.png', actions: [
      { type: 'hover', selector: '#hover span' }, { type: 'click', selector: '#click' },
      { type: 'focus', selector: '#query' }, { type: 'fill', selector: '#query', value: 'captured' },
    ] },
  ] }] });
  const result = run('--manifest', m);
  assert.equal(result.status, 0, result.stdout);
  const [coverage] = result.report.interactionCoverage;
  assert.equal(coverage.total, 6);
  assert.equal(coverage.unsampledEnabled, 2);
  assert.deepEqual(coverage.byAction, { click: 1, hover: 1, fill: 2, focus: 1 });
  assert.equal(coverage.inputsWithoutPopulatedScreenshot, 2);
  const find = id => coverage.controls.find(c => c.element === id);
  assert.deepEqual(find('#query').sampled, ['fill', 'focus']);
  assert(find('#query').populatedScreenshot);
  assert(!find('#empty').populatedScreenshot && !find('#off').populatedScreenshot);
  assert.deepEqual(find('#never').sampled, []);
  assert.match(result.stderr, /controls enabled but unsampled/);
});

test('action failure emits matching target, bounds, proposed point, overlay and before/after changes', t => {
  const { dir, json } = scratch(t);
  writeFileSync(join(dir, 'page.html'), `<!doctype html><style>
    #blocker { position:fixed; inset:0; z-index:5 }
    </style><button id="save" aria-expanded="false">Save</button><div id="blocker"></div>
    <script>setTimeout(() => document.querySelector('#save').setAttribute('aria-expanded','true'), 800)</script>`);
  const m = json('manifest.json', { components: [{ name: 'Blocking', states: [{
    name: 'Click', route: 'page.html', actions: [{ type: 'click', selector: '#save' }], assertions: [visible('#save')],
  }] }] });
  const result = run('--manifest', m);
  assert.equal(result.status, 1, result.stdout);
  const d = result.report.states[0].actions[0].diagnostic;
  assert.equal(d.selector, '#save');
  assert.equal(d.before.matchCount, 1);
  assert.equal(d.before.matches[0].topElement, '#blocker');
  assert(d.before.matches[0].candidatePoint.x > 0 && d.before.matches[0].box.width > 0);
  assert(d.before.matches[0].blocked);
  assert.equal(d.before.matches[0].state['aria-expanded'], 'false');
  assert.equal(d.after.matches[0].state['aria-expanded'], 'true');
  assert(d.changes.includes('matches'));
  assert.equal(d.after.pointerDown, null);
  assert.match(result.stderr, /#blocker/);
  assert.deepEqual(result.report.interactionCoverage[0].controls[0].sampled, []);
});

test('partial baseline warns before result details, no delta, and repeat advisories are grouped with their disposition', t => {
  const { dir, json } = scratch(t);
  copyFileSync(fixture('clean.html'), join(dir, 'page.html'));
  const states = ['first', 'second'].map(name => ({ name, route: 'page.html', assertions: [visible('#panel')], screenshot: name + '.png' }));
  const manifest = { density: { product: 'Fixture', regions: { content: ['#panel'] } }, components: [{ name: 'Density', states }] };
  const base = run('--manifest', json('baseline.manifest.json', manifest));
  assert.equal(base.status, 0, base.stdout);
  assert.equal(base.report.states[0].probes.density.axes.content.basis, 'partial');
  json('baseline.json', base.report);
  const result = run('--manifest', json('current.json', {
    ...manifest, density: { ...manifest.density, contentUnits: ['.card'], baseline: 'baseline.json' },
  }), '--allow-overwrite');
  assert.equal(result.status, 0, result.stdout);
  assert.equal(result.report.summary.baselineWarnings.length, 2);
  for (const row of result.report.states) assert.equal(row.probes.density.comparability, 'directional');
  assert(result.report.summary.baselineWarnings.every(w => w.code === 'baseline-content-partial'));
  assert.match(result.stderr.split('\n')[0], /WARNING.*baseline content.basis=partial/);
  const den7 = result.report.summary.advisories.filter(a => a.ruleId === 'DEN-7');
  assert.deepEqual(den7, [{ ruleId: 'DEN-7', level: 'advisory', disposition: 'discussion-only', count: 2, stateCount: 2, checks: ['density-directional'] }]);
  assert.equal(result.stderr.split('\n').filter(s => s.includes('DEN-7')).length, 1);
});

test('summary keeps discussion-only and review advisory evidence separate and merges input evidence by capture scope', () => {
  const findings = Array.from({ length: 21 }, () => ({ ruleId: 'DEN-3', check: 'range' }));
  const summary = advisorySummary([{ component: 'C', state: 's', probes: {
    density: { advisories: [...findings, { ruleId: 'DEN-6', check: 'needs-review', escalation: 'review' }] },
  } }]);
  assert.deepEqual(summary.map(a => [a.ruleId, a.count, a.disposition]), [['DEN-3', 21, 'discussion-only'], ['DEN-6', 1, 'review']]);
  const row = { route: 'page.html', viewport: { width: 1, height: 1 }, theme: null, scopeSelector: null };
  const input = { element: '#query', type: 'input:search', enabled: true, input: true };
  const samples = [
    { row, inventory: [{ ...input, populatedScreenshot: false }], actions: [{ element: '#query', type: 'fill' }] },
    { row, inventory: [{ ...input, populatedScreenshot: true }], actions: [] },
    { row: { ...row, scopeSelector: '#dialog' }, inventory: [{ ...input, populatedScreenshot: false }], actions: [] },
  ];
  const [merged, dialog] = interactionMatrix(samples);
  assert.equal(merged.unsampled, 0);
  assert.equal(merged.inputsWithoutPopulatedScreenshot, 0);
  assert.equal(dialog.inputsWithoutPopulatedScreenshot, 1);
});

test('even identical capture keys and measured crowding cannot pair two partial content axes', () => {
  const sample = {
    basis: 'partial',
    evidence: { captureKey: 'same', screenshotSha256: 'a'.repeat(64) },
    axes: { content: { basis: 'partial' }, load: { basis: 'measured' },
      crowding: { basis: 'measured', contourDensity: 0.1, contourCongestion: 0.2, hotP90: 0.1, uniformShare: 0.5 } },
  };
  assert.deepEqual(compareDensity(sample, sample), { comparability: 'directional', review: [], reduced: false });
});
