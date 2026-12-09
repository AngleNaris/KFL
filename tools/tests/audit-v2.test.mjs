import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const auditCli = fileURLToPath(new URL('../audit.mjs', import.meta.url));
const gridCli = fileURLToPath(new URL('../grid/audit.mjs', import.meta.url));

function runAudit(args, expectedStatus, env = process.env) {
  const r = spawnSync(process.execPath, [auditCli, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
    env,
  });
  assert.equal(r.status, expectedStatus, `exit=${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
  const report = JSON.parse(r.stdout);
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.exitCode, expectedStatus);
  return report;
}

const BASE_CSS =
  '<!doctype html><style>*:focus{outline:none}body{margin:0;font:14px sans-serif}button,input{min-width:44px;min-height:36px}</style>';

test('P0 security: screenshot path containment, symlink rejection, no silent overwrite, route protocol & html-root boundaries, grid overlayColor whitelist', () => {
  const outer = mkdtempSync(join(tmpdir(), 'kfl-sec-'));
  const work = join(outer, 'work');
  const outRoot = join(outer, 'out');
  const secretDir = join(outer, 'secret');
  mkdirSync(work, { recursive: true });
  mkdirSync(outRoot, { recursive: true });
  mkdirSync(secretDir, { recursive: true });

  const page = join(work, 'app.html');
  const outsideHtml = join(secretDir, 'secret.html');
  const manifest = join(work, 'manifest.json');
  writeFileSync(page, BASE_CSS + '<main><button id="ok">OK</button></main>');
  writeFileSync(outsideHtml, BASE_CSS + '<main><p>Secret</p></main>');

  // Create directory symlinks/junctions to test symlink escape defense.
  const outLink = join(outRoot, 'escape-link');
  const htmlLink = join(work, 'html-link');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(secretDir, outLink, linkType);
  symlinkSync(secretDir, htmlLink, linkType);

  const writeManifest = (stateOverrides) => {
    writeFileSync(
      manifest,
      JSON.stringify({
        components: [
          {
            name: 'Sec',
            states: [
              {
                name: 'initial',
                kind: 'initial',
                route: 'app.html',
                assertions: [{ type: 'visible', selector: '#ok' }],
                ...stateOverrides,
              },
            ],
          },
        ],
      }),
    );
  };

  try {
    // 1. Screenshot path traversal (../) rejected.
    writeManifest({ screenshot: '../secret/pwn.png' });
    let rep = runAudit(['--manifest', manifest, '--output-root', outRoot], 2);
    assert.match(rep.diagnostic.message, /escapes allowed --output-root/i);

    // 2. Screenshot absolute path rejected.
    writeManifest({ screenshot: join(outRoot, 'abs.png') });
    rep = runAudit(['--manifest', manifest, '--output-root', outRoot], 2);
    assert.match(rep.diagnostic.message, /must be relative/i);

    // 3. Screenshot symlink traversal rejected.
    writeManifest({ screenshot: 'escape-link/pwn.png' });
    rep = runAudit(['--manifest', manifest, '--output-root', outRoot], 2);
    assert.match(rep.diagnostic.message, /symbolic link/i);

    // 4. Refuse to overwrite existing file without --allow-overwrite.
    const existingShot = join(outRoot, 'existing.png');
    writeFileSync(existingShot, 'OLD-IMPORTANT-ASSET');
    writeManifest({ screenshot: 'existing.png' });
    rep = runAudit(['--manifest', manifest, '--output-root', outRoot], 2);
    assert.match(rep.diagnostic.message, /overwrite/i);
    assert.equal(readFileSync(existingShot, 'utf8'), 'OLD-IMPORTANT-ASSET');

    // 5. Explicit --allow-overwrite permits overwriting inside output-root.
    rep = runAudit(['--manifest', manifest, '--output-root', outRoot, '--allow-overwrite'], 0);
    assert.equal(rep.states[0].screenshot.path, resolve(existingShot));
    assert.match(rep.states[0].screenshot.sha256, /^[a-f0-9]{64}$/);
    assert.ok(rep.diagnostic?.browser?.path);
    assert.ok(rep.diagnostic?.browser?.version);
    assert.ok(rep.diagnostic?.browser?.source);

    // 6. Disallowed route protocols rejected.
    for (const badRoute of ['javascript:alert(1)', 'data:text/html,<p>x</p>', 'ftp://example.com/a.html']) {
      writeManifest({ route: badRoute });
      rep = runAudit(['--manifest', manifest], 2);
      assert.match(rep.diagnostic.message, /Disallowed route protocol/i);
    }

    // 7. file:// route escaping --html-root (relative and absolute) rejected.
    writeManifest({ route: '../secret/secret.html' });
    rep = runAudit(['--manifest', manifest, '--html-root', work], 2);
    assert.match(rep.diagnostic.message, /escapes allowed --html-root/i);

    writeManifest({ route: pathToFileURL(outsideHtml).href });
    rep = runAudit(['--manifest', manifest, '--html-root', work], 2);
    assert.match(rep.diagnostic.message, /escapes allowed --html-root/i);

    // 8. file:// symlink traversal rejected.
    writeManifest({ route: 'html-link/secret.html' });
    rep = runAudit(['--manifest', manifest, '--html-root', work], 2);
    assert.match(rep.diagnostic.message, /symbolic link/i);

    // 9. grid/audit.mjs overlayColor CSS injection rejected, valid CSS color accepted.
    const gridManifest = join(work, 'grid.json');
    const gridHtml = join(work, 'grid-page.html');
    writeFileSync(
      gridHtml,
      '<!doctype html><style>body{margin:0}.grid-container{max-width:1520px;margin:0 auto;padding:0 40px;box-sizing:border-box}.grid-row{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));column-gap:20px}[data-region=main]{grid-column:span 12}</style><div class="grid-container"><div class="grid-row"><section data-region="main">Grid</section></div></div>',
    );
    for (const badColor of [
      '#e00087} body{background:red}/*',
      'red; background:url(javascript:alert(1))',
      'expression(alert(1))',
      'not-a-color',
    ]) {
      writeFileSync(
        gridManifest,
        JSON.stringify({
          overlayColor: badColor,
          breakpoints: [{ id: 'd', minWidth: 0, columns: 12, gutter: 20, margin: 40, container: 1440 }],
          regions: [{ role: 'main', spans: { d: 12 } }],
        }),
      );
      const r = spawnSync(process.execPath, [gridCli, '--manifest', gridManifest, '--html', gridHtml, '--viewports', '1440'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      assert.equal(r.status, 2, `bad overlayColor should fail with exit 2: ${badColor}`);
    }

    writeFileSync(
      gridManifest,
      JSON.stringify({
        overlayColor: 'rgba(224, 0, 135, 0.5)',
        breakpoints: [{ id: 'd', minWidth: 0, columns: 12, gutter: 20, margin: 40, container: 1440 }],
        regions: [{ role: 'main', spans: { d: 12 } }],
      }),
    );
    const goodGrid = spawnSync(
      process.execPath,
      [gridCli, '--manifest', gridManifest, '--html', gridHtml, '--viewports', '1440', '--screenshot', join(outRoot, 'grid-shots')],
      { encoding: 'utf8', windowsHide: true },
    );
    assert.equal(goodGrid.status, 0, goodGrid.stdout + goodGrid.stderr);
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});

test('Zero false positives: Tailwind .flex, nav/tablist/pagination, 1 primary + 1 overflow row, ellipsis/line-clamp/.sr-only, custom modal, resting border-color focus & transparent outline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-neg-'));
  const html = join(dir, 'clean.html');
  const modalHtml = join(dir, 'modal.html');

  try {
    writeFileSync(
      html,
      `<!doctype html><style>
        body { margin: 0; font: 14px sans-serif; }
        .flex { display: flex; }
        .items-center { align-items: center; }
        .rounded-xl { border-radius: 16px; width: 260px; height: 120px; background: #eee; }
        .rounded-sm { border-radius: 4px; width: 260px; height: 120px; background: #ddd; }
        button { min-width: 44px; min-height: 36px; border: 1px solid #888; background: #fff; color: #111; }
        button:focus { outline: 2px solid transparent; border-color: #0066cc; }
        .ellipsis { width: 80px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .clamp { width: 120px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
        .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
        .tiny-clip { position: absolute; width: 1px; height: 1px; overflow: hidden; }
      </style>
      <nav aria-label="Main">
        <button>Home</button><button>Projects</button><button>Assets</button><button>Team</button><button>Billing</button>
      </nav>
      <div role="tablist">
        <button role="tab">Overview</button><button role="tab">Specs</button><button role="tab">History</button><button role="tab">Logs</button><button role="tab">Audit</button>
      </div>
      <div aria-label="Pagination">
        <button>Prev</button><button>1</button><button>2</button><button>3</button><button>Next</button>
      </div>
      <div class="flex items-center rounded-xl"><p class="ellipsis">A very long intentionally truncated heading with ellipsis</p></div>
      <div class="flex items-center rounded-sm"><p class="clamp">Line one text that deliberately wraps onto a second line and gets clamped nicely after two lines of prose</p></div>
      <span class="sr-only">Screen reader only context text that is clipped to 1x1</span>
      <span class="tiny-clip">1x1 visually hidden accessibility text</span>
      <ul>
        <li><span>Item Alpha</span><button>Open</button><button aria-haspopup="menu" aria-label="More actions">⋯</button></li>
        <li><span>Item Beta</span><button>Open</button><button aria-haspopup="menu" aria-label="More actions">⋯</button></li>
        <li><span>Item Gamma</span><button>Open</button><button aria-haspopup="menu" aria-label="More actions">⋯</button></li>
      </ul>`,
    );

    const clean = runAudit(['--html', html, '--probe', 'all'], 0);
    const probes = clean.states[0].probes;
    assert.equal(probes['action-hierarchy'].violations.length, 0);
    assert.equal(probes['overflow-occlusion'].violations.length, 0);
    assert.equal(probes.focus.violations.length, 0);
    assert.equal(probes.surface.violations.length, 0);
    // Tailwind .flex divs must NOT trigger radius-family-mismatch even in advisories.
    assert.ok(
      !probes.surface.advisories.some((a) => a.check === 'radius-family-mismatch' && a.element === '.flex'),
      JSON.stringify(probes.surface.advisories),
    );

    // Custom ARIA modal with backdrop covering background buttons must NOT false-flag background controls as occluded.
    writeFileSync(
      modalHtml,
      `<!doctype html><style>
        body { margin: 0; font: 14px sans-serif; }
        button { min-width: 80px; min-height: 36px; border: 1px solid #888; }
        button:focus { outline: none; border-color: #06c; }
        .backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 10; }
        .custom-dialog { position: fixed; top: 80px; left: 80px; width: 320px; padding: 20px; background: #fff; z-index: 20; }
      </style>
      <button id="bg-btn">Background Action</button>
      <div class="backdrop"></div>
      <div role="dialog" aria-modal="true" class="custom-dialog">
        <h2>Confirm</h2>
        <button id="dlg-ok">Confirm</button>
      </div>`,
    );
    const modalRep = runAudit(['--html', modalHtml, '--probe', 'overflow-occlusion'], 0);
    assert.equal(modalRep.states[0].probes['overflow-occlusion'].violations.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('True positives: blurred halo 0 0 4px 0, :focus-within, open Shadow DOM deep traversal, same-origin iframe, wrapped button wall, dynamic aria-label repeated rows, real clipping & partial occlusion, square geometry', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-pos-'));
  const html = join(dir, 'defects.html');

  try {
    writeFileSync(
      html,
      `<!doctype html><style>
        body { margin: 0; font: 14px sans-serif; }
        button, input { min-width: 90px; min-height: 36px; border: 1px solid #777; background: #fff; color: #111; }
        *:focus { outline: none; }
        #halo-btn:focus { box-shadow: 0 0 4px 0 rgba(59, 130, 246, 0.8); }
        .within-wrap { padding: 8px; border: 1px solid #ccc; }
        .within-wrap:focus-within { box-shadow: 0 0 0 2px #09f; }
        .clipped-box { width: 12px; overflow: hidden; white-space: nowrap; }
        .partial-cover { position: fixed; top: 0; left: 0; width: 140px; height: 22px; background: rgba(255,0,0,0.4); z-index: 5; }
        #partial-btn { position: fixed; top: 0; left: 0; width: 120px; height: 40px; }
        .round-box { width: 100px; height: 40px; border-radius: 8px; background: #eee; }
      </style>
      <div class="partial-cover"></div>
      <button id="partial-btn">Half Occluded</button>
      <div style="height: 60px"></div>
      <button id="halo-btn">Halo</button>
      <div class="within-wrap"><input id="within-in" value="x"></div>
      <div class="toolbar-wrapped">
        <span><button>One</button></span>
        <span><button>Two</button></span>
        <span><button>Three</button></span>
        <span><button>Four</button></span>
      </div>
      <ul>
        <li><h3>Project Alpha</h3><button aria-label="Edit Project Alpha"></button><button aria-label="Delete Project Alpha"></button></li>
        <li><h3>Project Beta</h3><button aria-label="Edit Project Beta"></button><button aria-label="Delete Project Beta"></button></li>
      </ul>
      <div class="clipped-box">DefinitelyClippedText</div>
      <div class="round-box">SquareFail</div>
      <div id="shadow-host"></div>
      <iframe id="same-origin-frame" width="160" height="60" srcdoc="<!doctype html><style>button{width:80px;height:36px}button:focus{outline:2px solid crimson}</style><button id='frame-btn'>In Frame</button>"></iframe>
      <script>
        const host = document.getElementById('shadow-host');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<style>button{width:80px;height:36px}button:focus{outline:none}#sd-bad:focus{outline:2px solid orange}</style>'
          + '<button id="sd-1">First</button><button id="sd-2">Second</button><button id="sd-bad">ThirdBad</button>';
      </script>`,
    );

    const rep = runAudit(['--html', html, '--probe', 'all', '--geometry', 'square'], 1);
    const st = rep.states[0];
    assert.ok(st.coverage.shadowRootsScanned >= 1, 'should scan open shadow root');
    assert.ok(st.coverage.framesScanned >= 1, 'should scan same-origin iframe');

    const focusChecks = st.probes.focus.violations.map((v) => `${v.check}:${v.element}`);
    assert.ok(focusChecks.some((c) => c.startsWith('focus-shadow:#halo-btn')), 'blurred 0 0 4px 0 halo: ' + focusChecks);
    assert.ok(focusChecks.some((c) => c.startsWith('focus-within-ring:')), 'focus-within ring: ' + focusChecks);
    assert.ok(focusChecks.some((c) => c.includes('#sd-bad')), 'deep open shadow DOM 3rd button focus: ' + focusChecks);
    assert.ok(focusChecks.some((c) => c.includes('#frame-btn')), 'same-origin iframe focus: ' + focusChecks);

    const ahChecks = st.probes['action-hierarchy'].violations.map((v) => v.check);
    assert.ok(ahChecks.includes('button-wall'), 'wrapped button wall: ' + ahChecks);
    assert.ok(ahChecks.includes('repeated-actions'), 'dynamic aria-label repeated rows: ' + ahChecks);

    const ooChecks = st.probes['overflow-occlusion'].violations.map((v) => v.check);
    assert.ok(ooChecks.includes('clipped'), 'real clipping: ' + ooChecks);
    assert.ok(ooChecks.includes('occluded'), 'partial edge occlusion: ' + ooChecks);

    const surfChecks = st.probes.surface.violations.map((v) => v.check);
    assert.ok(surfChecks.includes('rounded-rectangle'), 'square geometry catches rounded box: ' + surfChecks);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Severity alignment, reasoned exemptions, scopeSelector (with full-page overflow preserved), honest uncoveredSurfaces, multi-viewport/theme, async assertion retries, and state kind validation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-meta-'));
  const html = join(dir, 'app.html');
  const manifest = join(dir, 'states.json');

  try {
    writeFileSync(
      html,
      `<!doctype html><style>
        body { margin: 0; font: 14px sans-serif; }
        *:focus { outline: none; }
        button, input { min-width: 80px; min-height: 36px; border: 1px solid #888; background: #fff; }
        #legacy-bad:focus { outline: 2px solid red; }
        .small-badge { font-size: 9px; }
        .card { width: 120px; height: 60px; }
        .scrollbox { overflow: auto; height: 60px; width: 200px; }
      </style>
      <div id="legacy">
        <button id="legacy-bad">Legacy</button>
        <div role="toolbar"><button>A</button><button>B</button><button>C</button><button>D</button></div>
      </div>
      <section id="scoped-panel">
        <button id="async-btn">Load</button>
        <input id="async-in" value="">
        <output id="async-out">idle</output>
        <ul id="async-list"></ul>
        <span class="small-badge">9px advisory</span>
        <div class="card" style="border-radius:6px">A</div>
        <div class="card" style="border-radius:12px">B</div>
        <div class="scrollbox"><div style="height:200px">native scroll</div></div>
        <canvas id="stage" width="200" height="120"></canvas>
        <div id="closed-host"></div>
        <iframe sandbox="allow-scripts" srcdoc="<p>sandboxed</p>" width="100" height="40"></iframe>
      </section>
      <script>
        window.__TAURI__ = {};
        document.getElementById('closed-host').attachShadow({ mode: 'closed' }).innerHTML = '<button>Hidden</button>';
        document.getElementById('async-btn').addEventListener('click', () => {
          setTimeout(() => {
            document.getElementById('async-out').textContent = 'loaded';
            document.getElementById('async-in').value = 'ready';
            document.getElementById('async-list').innerHTML = '<li>1</li><li>2</li><li>3</li>';
          }, 220);
        });
      </script>`,
    );

    // 1. Scoped panel passes despite legacy defects outside scope; advisories do not cause exit 1;
    //    async text/value/count retries succeed; uncoveredSurfaces honestly flags canvas + closed-shadow + cross-origin-iframe + native-host-bridge!
    writeFileSync(
      manifest,
      JSON.stringify({
        components: [
          {
            name: 'Panel',
            scopeSelector: '#scoped-panel',
            states: [
              {
                name: 'loaded',
                kind: 'interaction',
                route: 'app.html',
                viewports: [
                  { width: 1024, height: 700, label: 'std' },
                  { width: 1440, height: 900, label: 'wide' },
                ],
                themes: ['light', 'dark'],
                actions: [{ type: 'click', selector: '#async-btn' }],
                assertions: [
                  { type: 'text', selector: '#async-out', equals: 'loaded' },
                  { type: 'value', selector: '#async-in', equals: 'ready' },
                  { type: 'count', selector: '#async-list li', equals: 3 },
                ],
                screenshot: 'shots/panel-{viewport}-{theme}.png',
              },
            ],
          },
        ],
      }),
    );

    const ok = runAudit(['--manifest', manifest], 0);
    assert.equal(ok.states.length, 4);
    const first = ok.states[0];
    assert.equal(first.kind, 'interaction');
    assert.equal(first.theme, 'light');
    assert.equal(first.scopeSelector, '#scoped-panel');
    assert.equal(first.probes.surface.exitCode, 0);
    assert.equal(first.probes.surface.violations.length, 0);
    const advChecks = first.probes.surface.advisories.map((a) => a.check);
    assert.ok(advChecks.includes('type-floor'), 'TYP-1 should be advisory: ' + advChecks);
    assert.ok(advChecks.includes('radius-family-mismatch'), 'RAD-5 should be advisory: ' + advChecks);
    assert.ok(advChecks.includes('default-scrollbar'), 'SCR-1 should be advisory: ' + advChecks);

    const uncoveredKinds = first.coverage.uncoveredSurfaces.map((u) => u.kind);
    assert.equal(first.coverage.complete, false);
    for (const kind of ['canvas', 'closed-shadow-root', 'cross-origin-iframe', 'native-host-bridge']) {
      assert.ok(uncoveredKinds.includes(kind), `missing uncoveredSurface ${kind}: ${uncoveredKinds}`);
    }

    // 2. Adopting TYP-1 promotes type-floor to required violation (exit 1).
    const adopted = runAudit(['--html', html, '--scope', '#scoped-panel', '--probe', 'surface', '--adopt-rules', 'TYP-1'], 1);
    assert.ok(adopted.states[0].probes.surface.violations.some((v) => v.check === 'type-floor'));

    // 3. Reasoned exemption suppresses exit 1 while preserving raw measurement & exemption metadata.
    writeFileSync(
      manifest,
      JSON.stringify({
        exemptions: [
          {
            rule: 'INT-2',
            check: 'focus-outline',
            component: 'LegacyComp',
            selector: '#legacy-bad',
            reason: 'Approved legacy host focus ring in G2 baseline',
            disposition: 'inherited-baseline',
          },
        ],
        components: [
          {
            name: 'LegacyComp',
            scopeSelector: '#legacy',
            states: [
              {
                name: 'init',
                kind: 'initial',
                route: 'app.html',
                assertions: [{ type: 'visible', selector: '#legacy-bad' }],
                exemptions: [
                  {
                    rule: 'MIN-7',
                    check: 'button-wall',
                    reason: 'Legacy toolbar migration deferred to phase 2',
                    disposition: 'approved-exception',
                  },
                ],
              },
            ],
          },
        ],
      }),
    );
    const exemptedRep = runAudit(['--manifest', manifest], 0);
    assert.equal(exemptedRep.states[0].probes.focus.violations.length, 0);
    assert.equal(exemptedRep.states[0].probes.focus.exempted.length, 1);
    assert.equal(exemptedRep.states[0].probes.focus.exempted[0].exemption.reason, 'Approved legacy host focus ring in G2 baseline');
    assert.ok(exemptedRep.states[0].probes.focus.exempted[0].measured);

    // 4. Exemption without reason is rejected (exit 2).
    writeFileSync(
      manifest,
      JSON.stringify({
        exemptions: [{ rule: 'INT-2', reason: '   ' }],
        components: [{ name: 'X', states: [{ name: 's', kind: 'initial', route: 'app.html', assertions: [{ type: 'visible', selector: '#legacy-bad' }] }] }],
      }),
    );
    runAudit(['--manifest', manifest], 2);

    // 5. kind: "interaction" without real trigger action (empty or wait-only) rejected (exit 2).
    writeFileSync(
      manifest,
      JSON.stringify({
        components: [
          {
            name: 'FakeInteraction',
            states: [
              {
                name: 'fake',
                kind: 'interaction',
                route: 'app.html',
                actions: [{ type: 'wait', selector: '#async-btn' }],
                assertions: [{ type: 'visible', selector: '#async-btn' }],
              },
            ],
          },
        ],
      }),
    );
    runAudit(['--manifest', manifest], 2);

    // 6. scopeSelector matching 0 elements returns exit 2 (no fake green).
    const emptyScope = runAudit(['--html', html, '--scope', '#does-not-exist', '--probe', 'all'], 2);
    assert.equal(emptyScope.states[0].probes['overflow-occlusion'].exitCode, 2);

    // 7. Full-page horizontal overflow still caught even when scopeSelector targets clean panel.
    const overflowHtml = join(dir, 'scoped-overflow.html');
    writeFileSync(
      overflowHtml,
      BASE_CSS + '<div style="width:2400px;height:1px"></div><section id="clean-panel"><button>Save</button></section>',
    );
    const overflowRep = runAudit(['--html', overflowHtml, '--scope', '#clean-panel', '--probe', 'overflow-occlusion'], 1);
    assert.ok(overflowRep.states[0].probes['overflow-occlusion'].violations.some((v) => v.check === 'viewport-overflow'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('State isolation: surface target sampling restores window and container scroll positions cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-iso-'));
  const html = join(dir, 'scroll-state.html');
  const manifest = join(dir, 'manifest.json');
  const { launchChromium } = await import('../lib/browser.mjs');
  const { inspect } = await import('../lib/surface.mjs');
  let browser;
  try {
    const items = Array.from({ length: 25 }, (_, i) => `<li><a href="#item-${i}" style="display:block;width:120px;height:40px;margin:8px">Item ${i}</a></li>`).join('');
    writeFileSync(
      html,
      `<!doctype html><style>*:focus{outline:none}body{margin:0;font:14px sans-serif}.pane{overflow:auto;height:120px;width:200px}ul{margin:0;padding:0;list-style:none}</style>
      <button id="scroll-trigger" style="width:120px;height:40px">Scroll</button>
      <nav class="pane" id="pane"><ul>${items}</ul></nav>
      <div style="height:1200px"></div>
      <button id="bottom-btn" style="width:120px;height:40px">Bottom</button>
      <script>
        document.getElementById('scroll-trigger').addEventListener('click', () => {
          document.getElementById('pane').scrollTop = 240;
          window.scrollTo(0, 400);
          document.body.dataset.scrolled = 'yes';
        });
      </script>`,
    );
    writeFileSync(
      manifest,
      JSON.stringify({
        components: [
          {
            name: 'ScrollPane',
            states: [
              {
                name: 'scrolled',
                kind: 'interaction',
                route: 'scroll-state.html',
                actions: [{ type: 'click', selector: '#scroll-trigger' }],
                assertions: [{ type: 'visible', selector: 'body[data-scrolled="yes"]' }],
              },
            ],
          },
        ],
      }),
    );
    const rep = runAudit(['--manifest', manifest], 0);
    assert.equal(rep.states[0].exitCode, 0);
    assert.equal(rep.states[0].probes.surface.exitCode, 0);
    assert.equal(rep.states[0].probes['overflow-occlusion'].exitCode, 0);

    // Directly verify pixel-exact scroll restoration after surface.inspect().
    browser = await launchChromium('iso-test');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(pathToFileURL(html).href);
    await page.locator('#scroll-trigger').click();
    const before = await page.evaluate(() => ({ winY: window.scrollY, paneTop: document.getElementById('pane').scrollTop }));
    assert.equal(before.winY, 400);
    assert.equal(before.paneTop, 240);
    await page.evaluate(inspect, { touch: false, geometry: 'rounded' });
    const after = await page.evaluate(() => ({ winY: window.scrollY, paneTop: document.getElementById('pane').scrollTop }));
    assert.equal(after.winY, 400);
    assert.equal(after.paneTop, 240);
  } finally {
    await browser?.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
