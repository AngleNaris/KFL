import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const auditCli = fileURLToPath(new URL('../audit.mjs', import.meta.url));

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

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(buf) {
  assert.ok(buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIG), 'Expected valid PNG binary');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test('Micro-geometry true positives: slider rotate+translate drift, off-center radio/checkbox/switch/progressbar, .p-3 !important symbol button hijack, off-center SVG button, overflow:hidden shaved rotated tag & pseudo tip, Shadow DOM & iframe', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-micro-pos-'));
  const html = join(dir, 'defects.html');

  try {
    writeFileSync(
      html,
      `<!doctype html>
      <style>
        * { box-sizing: border-box; }
        body { margin: 24px; font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #181a20; color: #f1f3f8; display: flex; flex-direction: column; gap: 28px; }
        *:focus { outline: none; }

        /* 1. Slider thumb with individual rotate + transform: translate(-50%, -50%) -> ~2.9px vertical drift */
        .slider-wrap { position: relative; width: 200px; height: 24px; display: flex; align-items: center; }
        .slider-track { width: 100%; height: 4px; background: #3b4252; }
        .slider-thumb-bug {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 14px;
          height: 14px;
          background: #f59e0b;
          border: 1px solid #fef3c7;
          rotate: 45deg;
          transform: translate(-50%, -50%);
        }

        /* 1b. WAI-ARIA APG thumb-as-role slider shifted 3.5px off sibling track */
        .apg-slider { position: relative; width: 180px; height: 24px; }
        .apg-track { position: absolute; left: 0; right: 0; top: 10px; height: 4px; background: #4c566a; }
        .apg-thumb-bug {
          position: absolute;
          left: 80px;
          top: 8.5px; /* track center is 12px; 14px thumb center at 15.5px -> 3.5px off */
          width: 14px;
          height: 14px;
          background: #38bdf8;
        }

        /* 2. Switch thumb vertically off-center by 3px */
        .switch-bug {
          position: relative;
          width: 44px;
          height: 24px;
          background: #334155;
          border-radius: 999px;
          border: 1px solid #64748b;
          padding: 0;
        }
        .switch-knob-bug {
          position: absolute;
          left: 4px;
          top: 6px; /* center 15px vs track center 12px -> 3px off */
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: #f8fafc;
        }

        /* 3. Radio inner dot off-center by 3px */
        .radio-bug {
          position: relative;
          width: 20px;
          height: 20px;
          border: 2px solid #94a3b8;
          border-radius: 50%;
          background: transparent;
        }
        .radio-dot-bug {
          position: absolute;
          left: 8px;
          top: 8px; /* 8x8 dot center (12,12) vs 20x20 outer center (10,10) -> 2.83px off */
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #38bdf8;
        }

        /* 4. Checkbox SVG checkmark shifted 3px off-center */
        .checkbox-bug {
          position: relative;
          width: 20px;
          height: 20px;
          border: 1px solid #94a3b8;
          background: #1e293b;
        }
        .checkbox-bug svg {
          position: absolute;
          left: 5px;
          top: 6px; /* 14x14 svg center (12,13) vs (10,10) -> 3.61px off */
          width: 14px;
          height: 14px;
        }

        /* 5. Progressbar fill off vertical centerline by 3px */
        .progress-bug {
          position: relative;
          width: 180px;
          height: 10px;
          background: #334155;
        }
        .progress-fill-bug {
          position: absolute;
          left: 0;
          top: 5px; /* 6px fill center 8px vs 10px track center 5px -> 3px off */
          width: 90px;
          height: 6px;
          background: #22c55e;
        }

        /* 6. Global CSS .p-3 !important polluting a compact 24x24 '-' button -> pushed ~7px down/overflowing */
        .p-3 { padding: 12px !important; }
        .mini-step-btn {
          display: inline-block;
          width: 24px;
          height: 24px;
          border: 1px solid #64748b;
          background: #1e293b;
          color: #f8fafc;
          font-size: 16px;
          line-height: 1;
          text-align: center;
        }

        /* 7. Compact single-SVG button pushed off-center by asymmetric padding */
        .icon-btn-bug {
          display: inline-flex;
          align-items: center;
          justify-content: flex-start;
          width: 32px;
          height: 32px;
          padding: 4px 2px 4px 12px;
          border: 1px solid #64748b;
          background: #1e293b;
          color: #f8fafc;
        }

        /* 8. Rotated diamond tag top tip shaved flat by ~1.5px inside overflow: hidden container */
        .tag-clip-host {
          height: 24px;
          width: 60px;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #252a34;
        }
        .rotated-tag-bug {
          width: 19.2px;
          height: 19.2px; /* 19.2 * sqrt(2) = 27.15px -> 1.58px cut top & bottom */
          background: #e11d48;
          transform: rotate(45deg);
        }

        /* 9. Compact button ::after rotated arrow tip shaved by overflow: clip */
        .pseudo-clip-host {
          position: relative;
          width: 36px;
          height: 24px;
          overflow: clip;
          background: #1e293b;
          border: 1px solid #64748b;
        }
        .pseudo-clip-host::after {
          content: "";
          position: absolute;
          left: 12px;
          top: -3px;
          width: 12px;
          height: 12px;
          background: #a855f7;
          transform: rotate(45deg);
        }
      </style>

      <div id="slider-rotate-bug" role="slider" aria-label="Intensity" aria-valuenow="50" class="slider-wrap">
        <div class="slider-track"></div>
        <div id="slider-thumb-bug" class="slider-thumb-bug"></div>
      </div>

      <div class="apg-slider">
        <div class="apg-track"></div>
        <div id="apg-slider-bug" role="slider" aria-label="APG Slider" aria-valuenow="40" class="apg-thumb-bug"></div>
      </div>

      <button id="switch-bug" role="switch" aria-checked="false" aria-label="Mute" class="switch-bug">
        <span id="switch-knob-bug" class="switch-knob-bug"></span>
      </button>

      <div id="radio-bug" role="radio" aria-checked="true" aria-label="Mode A" class="radio-bug">
        <span id="radio-dot-bug" class="radio-dot-bug"></span>
      </div>

      <div id="checkbox-bug" role="checkbox" aria-checked="true" aria-label="Agree" class="checkbox-bug">
        <svg id="checkbox-svg-bug" viewBox="0 0 16 16" fill="none" stroke="#38bdf8" stroke-width="2"><path d="M3 8l3 3 7-7"/></svg>
      </div>

      <div id="progress-bug" role="progressbar" aria-valuenow="50" aria-valuemax="100" class="progress-bug">
        <div id="progress-fill-bug" class="progress-fill-bug"></div>
      </div>

      <button id="symbol-p3-bug" class="mini-step-btn p-3" aria-label="Decrease">-</button>

      <button id="icon-asym-bug" class="icon-btn-bug" aria-label="Close">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3l10 10M13 3L3 13"/></svg>
      </button>

      <div class="tag-clip-host">
        <span id="rotated-tag-bug" class="rotated-tag-bug"></span>
      </div>

      <button id="pseudo-clip-bug" class="pseudo-clip-host" aria-label="Pin"></button>

      <div id="shadow-micro-host"></div>
      <iframe id="frame-micro" width="120" height="60" srcdoc="<!doctype html><style>body{margin:8px}.r{position:relative;width:20px;height:20px;border:2px solid #999;border-radius:50%}.d{position:absolute;left:9px;top:9px;width:6px;height:6px;border-radius:50%;background:#09f}</style><div role='radio' aria-checked='true' class='r'><span id='frame-dot-bug' class='d'></span></div>"></iframe>
      <script>
        const root = document.getElementById('shadow-micro-host').attachShadow({ mode: 'open' });
        root.innerHTML = '<style>.r{position:relative;width:20px;height:20px;border:2px solid #999;border-radius:50%}.d{position:absolute;left:9px;top:9px;width:6px;height:6px;border-radius:50%;background:#f09}</style>'
          + '<div role="radio" aria-checked="true" class="r"><span id="shadow-dot-bug" class="d"></span></div>';
      </script>`,
    );

    const rep = runAudit(['--html', html, '--probe', 'micro-geometry'], 1);
    const mg = rep.states[0].probes['micro-geometry'];
    assert.ok(mg.coverage.shadowRootsScanned >= 1, 'should scan open shadow root');
    assert.ok(mg.coverage.framesScanned >= 1, 'should scan same-origin iframe');

    const vKeys = mg.violations.map((v) => `${v.check}:${v.element}`);
    const aKeys = mg.advisories.map((a) => `${a.check}:${a.element}`);

    for (const expected of [
      'micro-aria-alignment:#slider-thumb-bug',
      'micro-aria-alignment:#apg-slider-bug',
      'micro-aria-alignment:#switch-knob-bug',
      'micro-aria-alignment:#radio-dot-bug',
      'micro-aria-alignment:#checkbox-svg-bug',
      'micro-aria-alignment:#progress-fill-bug',
      'micro-aria-alignment:#shadow-dot-bug',
      'micro-aria-alignment:#frame-dot-bug',
      'micro-icon-button-centering:#symbol-p3-bug',
      'micro-icon-button-centering:#icon-asym-bug',
      'micro-overflow-clipping:#rotated-tag-bug',
      'micro-overflow-clipping:#pseudo-clip-bug::after',
    ]) {
      assert.ok(vKeys.includes(expected), `Missing required violation ${expected}; got:\n${vKeys.join('\n')}`);
    }

    assert.ok(
      aKeys.includes('css-rotate-transform-conflict:#slider-thumb-bug'),
      `Missing Layer 2 rotate+transform advisory; got: ${aKeys.join(', ')}`,
    );
    assert.ok(
      aKeys.includes('css-padding-box-hijack:#symbol-p3-bug'),
      `Missing Layer 2 padding hijack advisory on #symbol-p3-bug; got: ${aKeys.join(', ')}`,
    );
    assert.ok(
      aKeys.includes('css-padding-box-hijack:#icon-asym-bug'),
      `Missing Layer 2 asymmetric padding advisory on #icon-asym-bug; got: ${aKeys.join(', ')}`,
    );

    // Every Layer 1 violation has ruleId ALN-21 and level required.
    for (const v of mg.violations) {
      assert.equal(v.ruleId, 'ALN-21');
      assert.equal(v.level, 'required');
      assert.ok(v.measured);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Micro-geometry zero false positives: clean controls, <= 1.5px optical nudges, label-inclusive radios/switches, and deliberately tilted -2.5deg ~ +2.5deg scrapbook sticker cards', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kfl-micro-neg-'));
  const html = join(dir, 'clean.html');
  const advOnlyHtml = join(dir, 'advisory-only.html');

  try {
    writeFileSync(
      html,
      `<!doctype html>
      <style>
        * { box-sizing: border-box; }
        body { margin: 32px; font: 14px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #faf6ee; color: #2b241d; display: flex; flex-direction: column; gap: 28px; }
        *:focus { outline: none; }

        /* Clean rotated diamond slider using proper single transform order (translate THEN rotate) */
        .slider-ok { position: relative; width: 200px; height: 24px; display: flex; align-items: center; }
        .slider-track { width: 100%; height: 4px; background: #cbd5e1; }
        .slider-thumb-ok {
          position: absolute;
          left: 50%;
          top: 50%;
          width: 14px;
          height: 14px;
          background: #0f766e;
          transform: translate(-50%, -50%) rotate(45deg);
        }

        /* Clean slider with 1.0px optical nudge (<= 1.5px tolerance) */
        .slider-thumb-optical {
          position: absolute;
          left: 60%;
          top: calc(50% + 1px);
          width: 14px;
          height: 14px;
          border-radius: 50%;
          background: #0f766e;
          transform: translate(-50%, -50%);
        }

        /* Clean switch (both pure pill and label-inclusive) */
        .switch-ok {
          position: relative;
          width: 44px;
          height: 24px;
          border-radius: 999px;
          background: #0f766e;
          border: none;
          padding: 0;
        }
        .switch-knob-ok {
          position: absolute;
          right: 3px;
          top: 50%;
          transform: translateY(-50%);
          width: 18px;
          height: 18px;
          border-radius: 50%;
          background: #fff;
        }
        .switch-with-label {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          background: none;
          border: none;
          padding: 4px 8px;
        }
        .switch-track-inline {
          position: relative;
          width: 40px;
          height: 22px;
          border-radius: 999px;
          background: #94a3b8;
        }
        .switch-track-inline span {
          position: absolute;
          left: 3px;
          top: 50%;
          transform: translateY(-50%);
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: #fff;
        }

        /* Clean radio (exact + 1.2px optical nudge + label-inclusive) */
        .radio-ok {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 20px;
          height: 20px;
          border: 2px solid #0f766e;
          border-radius: 50%;
        }
        .radio-dot-ok { width: 8px; height: 8px; border-radius: 50%; background: #0f766e; }
        .radio-dot-optical { width: 8px; height: 8px; border-radius: 50%; background: #0f766e; transform: translateX(1.2px); }
        .radio-labeled { display: inline-flex; align-items: center; gap: 8px; }

        /* Clean checkbox */
        .checkbox-ok {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 20px;
          height: 20px;
          border: 1px solid #0f766e;
          background: #0f766e;
        }

        /* Clean progressbar */
        .progress-ok { position: relative; width: 180px; height: 8px; background: #e2e8f0; display: flex; align-items: center; }
        .progress-fill-ok { width: 65%; height: 8px; background: #0f766e; }

        /* Clean icon buttons (exact + play icon 1px optical nudge) and symbol buttons (-, +, ×) */
        .icon-btn-ok {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 32px;
          height: 32px;
          padding: 0;
          border: 1px solid #cbd5e1;
          background: #fff;
          color: #0f172a;
          font-size: 16px;
          line-height: 1;
        }
        .play-optical svg { transform: translateX(1px); }

        /* Clean rotated tag with adequate breathing room inside overflow: hidden */
        .tag-ok-host {
          height: 32px;
          width: 60px;
          overflow: hidden;
          display: flex;
          align-items: center;
          justify-content: center;
          background: #e2e8f0;
        }
        .rotated-tag-ok { width: 18px; height: 18px; background: #0f766e; transform: rotate(45deg); }

        /* Deliberately styled tilted scrapbook sticker cards (-2.5deg ~ +2.5deg) — MUST NEVER false-flag! */
        .scrapbook-row {
          display: flex;
          gap: 28px;
          padding: 20px;
        }
        .scrapbook-card {
          width: 220px;
          min-height: 150px;
          padding: 16px;
          background: #fffdf7;
          border: 1px solid #d6cbb8;
          box-shadow: 0 4px 14px rgba(43, 36, 29, 0.12);
        }
        .tilt-neg-25 { transform: rotate(-2.5deg); }
        .tilt-pos-25 { rotate: 2.5deg; }
        .tilt-neg-12 { transform: rotate(-1.2deg); }
        .tilt-pos-18 { rotate: 1.8deg; }
        .mini-sticker {
          display: inline-block;
          padding: 2px 8px;
          background: #fde68a;
          font-size: 12px;
          rotate: -2.2deg;
        }
      </style>

      <div id="slider-ok" role="slider" aria-label="Volume" aria-valuenow="50" class="slider-ok">
        <div class="slider-track"></div>
        <div class="slider-thumb-ok"></div>
      </div>

      <div id="slider-optical-ok" role="slider" aria-label="Optical" aria-valuenow="60" class="slider-ok">
        <div class="slider-track"></div>
        <div class="slider-thumb-optical"></div>
      </div>

      <button id="switch-ok" role="switch" aria-checked="true" aria-label="Dark mode" class="switch-ok">
        <span class="switch-knob-ok"></span>
      </button>

      <button id="switch-labeled-ok" role="switch" aria-checked="false" class="switch-with-label">
        <span class="switch-track-inline"><span></span></span>
        <span>Auto-save</span>
      </button>

      <div id="radio-ok" role="radio" aria-checked="true" aria-label="Exact" class="radio-ok"><span class="radio-dot-ok"></span></div>
      <div id="radio-optical-ok" role="radio" aria-checked="true" aria-label="Optical" class="radio-ok"><span class="radio-dot-optical"></span></div>
      <div id="radio-labeled-ok" role="radio" aria-checked="true" class="radio-labeled">
        <span class="radio-ok"><span class="radio-dot-ok"></span></span>
        <span>Parchment</span>
      </div>

      <div id="checkbox-ok" role="checkbox" aria-checked="true" aria-label="Done" class="checkbox-ok">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#fff" stroke-width="2"><path d="M3 8l3 3 7-7"/></svg>
      </div>

      <div id="progress-ok" role="progressbar" aria-valuenow="65" aria-valuemax="100" class="progress-ok">
        <div class="progress-fill-ok"></div>
      </div>

      <div style="display:flex;gap:10px">
        <button id="btn-minus-ok" class="icon-btn-ok" aria-label="Minus">-</button>
        <button id="btn-plus-ok" class="icon-btn-ok" aria-label="Plus">+</button>
        <button id="btn-close-ok" class="icon-btn-ok" aria-label="Close">×</button>
        <button id="btn-svg-ok" class="icon-btn-ok" aria-label="Settings">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="8" r="5"/></svg>
        </button>
        <button id="btn-play-optical-ok" class="icon-btn-ok play-optical" aria-label="Play">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><polygon points="4,2 14,8 4,14"/></svg>
        </button>
      </div>

      <div class="tag-ok-host"><span id="rotated-tag-ok" class="rotated-tag-ok"></span></div>

      <section class="scrapbook-row" aria-label="Scrapbook cards">
        <article id="card-tilt-1" class="scrapbook-card tilt-neg-25">
          <span class="mini-sticker">Note #1</span>
          <h3>Moonlight Recipe</h3>
          <p>Hand-tilted -2.5deg scrapbook sticker card.</p>
          <button class="icon-btn-ok" aria-label="Pin"><svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><circle cx="8" cy="8" r="4"/></svg></button>
        </article>
        <article id="card-tilt-2" class="scrapbook-card tilt-pos-25">
          <h3>Starlight Press</h3>
          <p>Hand-tilted +2.5deg using individual CSS rotate.</p>
        </article>
        <article id="card-tilt-3" class="scrapbook-card tilt-neg-12">
          <h3>Herbarium</h3>
          <p>Subtle -1.2deg angle.</p>
        </article>
        <article id="card-tilt-4" class="scrapbook-card tilt-pos-18">
          <h3>Ink Blot</h3>
          <p>Subtle +1.8deg angle.</p>
        </article>
      </section>`,
    );

    const clean = runAudit(['--html', html, '--probe', 'micro-geometry'], 0);
    const mg = clean.states[0].probes['micro-geometry'];
    assert.equal(mg.violations.length, 0, JSON.stringify(mg.violations, null, 2));
    assert.equal(mg.advisories.length, 0, JSON.stringify(mg.advisories, null, 2));

    // Layer 2 advisory-only page must NOT fail exitCode (stays 0) unless explicitly adopted.
    writeFileSync(
      advOnlyHtml,
      `<!doctype html><style>
        body { margin: 40px; }
        #adv-badge { width: 40px; height: 24px; background: #0ea5e9; rotate: 12deg; transform: translateX(4px); }
      </style><div id="adv-badge"></div>`,
    );
    const advPass = runAudit(['--html', advOnlyHtml, '--probe', 'micro-geometry'], 0);
    assert.equal(advPass.states[0].probes['micro-geometry'].violations.length, 0);
    assert.ok(
      advPass.states[0].probes['micro-geometry'].advisories.some((a) => a.check === 'css-rotate-transform-conflict'),
    );

    const advAdopted = runAudit(
      ['--html', advOnlyHtml, '--probe', 'micro-geometry', '--adopt-rules', 'css-rotate-transform-conflict'],
      1,
    );
    assert.ok(
      advAdopted.states[0].probes['micro-geometry'].violations.some((v) => v.check === 'css-rotate-transform-conflict'),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Layer 3 3x Contact Sheet generation, P0 path/symlink/no-overwrite security, explicit microTargets, scroll restoration, and reasoned exemptions', () => {
  const outer = mkdtempSync(join(tmpdir(), 'kfl-micro-sheet-'));
  const work = join(outer, 'work');
  const outRoot = join(outer, 'out');
  const secretDir = join(outer, 'secret');
  mkdirSync(work, { recursive: true });
  mkdirSync(outRoot, { recursive: true });
  mkdirSync(secretDir, { recursive: true });

  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(secretDir, join(outRoot, 'escape-link'), linkType);

  const html = join(work, 'page.html');
  const manifest = join(work, 'manifest.json');

  writeFileSync(
    html,
    `<!doctype html><style>
      * { box-sizing: border-box; }
      body { margin: 24px; font: 14px sans-serif; }
      *:focus { outline: none; }
      .p-3 { padding: 12px !important; }
      #bad-btn { display: inline-block; width: 24px; height: 24px; border: 1px solid #333; background: #fff; font-size: 16px; line-height: 1; }
      #good-btn { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; padding: 0; border: 1px solid #333; background: #fff; font-size: 16px; }
    </style>
    <button id="bad-btn" class="p-3" aria-label="Minus">-</button>
    <div style="height: 1400px"></div>
    <button id="good-btn" aria-label="Plus">+</button>`,
  );

  try {
    // 1. P0 security: traversal, absolute path, symlink, and silent overwrite rejected on --micro-crops.
    let rep = runAudit(['--html', html, '--probe', 'micro-geometry', '--output-root', outRoot, '--micro-crops', '../secret/pwn.png'], 2);
    assert.match(rep.diagnostic.message, /escapes allowed --output-root/i);

    rep = runAudit(['--html', html, '--probe', 'micro-geometry', '--output-root', outRoot, '--micro-crops', join(outRoot, 'abs.png')], 2);
    assert.match(rep.diagnostic.message, /must be relative/i);

    rep = runAudit(['--html', html, '--probe', 'micro-geometry', '--output-root', outRoot, '--micro-crops', 'escape-link/pwn.png'], 2);
    assert.match(rep.diagnostic.message, /symbolic link/i);

    const existing = join(outRoot, 'sheet.png');
    writeFileSync(existing, 'DO-NOT-OVERWRITE');
    rep = runAudit(['--html', html, '--probe', 'micro-geometry', '--output-root', outRoot, '--micro-crops', 'sheet.png'], 2);
    assert.match(rep.diagnostic.message, /overwrite/i);
    assert.equal(readFileSync(existing, 'utf8'), 'DO-NOT-OVERWRITE');

    // 2. Explicit --allow-overwrite writes valid 3x PNG Contact Sheet with accurate sha256 & target metadata.
    rep = runAudit(
      [
        '--html',
        html,
        '--probe',
        'micro-geometry',
        '--output-root',
        outRoot,
        '--micro-crops',
        'sheet.png',
        '--micro-targets',
        '#bad-btn, #good-btn',
        '--allow-overwrite',
      ],
      1,
    );
    const mc = rep.states[0].microCrops;
    assert.ok(mc);
    assert.equal(mc.path, resolve(existing));
    assert.equal(mc.scale, 3);
    assert.equal(mc.paddingPx, 24);
    assert.equal(mc.targetCount, 2);
    const pngBytes = readFileSync(existing);
    assert.equal(mc.sha256, createHash('sha256').update(pngBytes).digest('hex'));
    const dims = readPngDimensions(pngBytes);
    assert.ok(dims.width >= 1000 && dims.height >= 300, `Unexpected contact sheet dims: ${JSON.stringify(dims)}`);
    assert.equal(mc.targets.find((t) => t.element === '#bad-btn')?.status, 'fail');
    assert.equal(mc.targets.find((t) => t.element === '#good-btn')?.status, 'ok');

    // 3. Explicit --micro-targets matching 0 elements fails with exit 2 (no fake green).
    runAudit(
      [
        '--html',
        html,
        '--probe',
        'micro-geometry',
        '--output-root',
        outRoot,
        '--micro-crops',
        'missing-target.png',
        '--micro-targets',
        '#nonexistent-control',
      ],
      2,
    );

    // 4. Manifest mode with microCrops + reasoned exemption suppresses exit 1 while preserving raw measurement.
    writeFileSync(
      manifest,
      JSON.stringify({
        exemptions: [
          {
            rule: 'ALN-21',
            check: 'micro-icon-button-centering',
            selector: '#bad-btn',
            reason: 'Legacy stepper migration tracked in follow-up ticket',
            disposition: 'approved-exception',
          },
        ],
        components: [
          {
            name: 'Stepper',
            states: [
              {
                name: 'initial',
                kind: 'initial',
                route: 'page.html',
                assertions: [{ type: 'visible', selector: '#bad-btn' }],
                microCrops: 'manifest-sheet.png',
                microTargets: ['#bad-btn', '#good-btn'],
              },
            ],
          },
        ],
      }),
    );
    const mRep = runAudit(['--manifest', manifest, '--output-root', outRoot], 0);
    assert.equal(mRep.states[0].probes['micro-geometry'].violations.length, 0);
    assert.equal(mRep.states[0].probes['micro-geometry'].exempted.length, 1);
    assert.ok(mRep.states[0].microCrops);
    readPngDimensions(readFileSync(join(outRoot, 'manifest-sheet.png')));
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
});
