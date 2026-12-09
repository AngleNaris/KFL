#!/usr/bin/env node
// KFL surface tools — audit.mjs
// Audits what a rendered page paints, independent of any grid manifest:
//   radius   --geometry rounded (default), KFL Corner Radius: one radius per
//            component family; a clearly larger family (short side >= 2x) uses a
//            larger radius, because equal CSS radii look sharper on larger boxes;
//            a rounded box sitting in a rounded ancestor's corner is concentric
//            (inner radius = outer radius - inset) and leaves the size scale.
//            Square boxes, pills and circles are exempt; square-only designs pass.
//   corners  --geometry square, the reference kit's contract: no rounded
//            rectangles. Every rendered box and ::before/::after is sharp, or a
//            true circle/ellipse with no straight edge left. Pills, partly rounded
//            corners, SVG <rect rx>, round stroke caps/joins, and clip-path "round"
//            insets all fail. Circles are listed so a reviewer can confirm each
//            one is an affordance.
//   type     Type Legibility floors on the rendered size (transforms included):
//            10px for Latin text, 12px for text containing CJK.
//   targets  Interaction Baseline: every pointer target offers a 24x24 hit area
//            (WCAG 2.5.8). Touch viewports also report targets under 44x44.
//            Hit-tested, so associated labels and pseudo-element hit areas count;
//            inline links inside running text and targets parked outside the
//            viewport (a skip link before focus) are exempt.
//   scrollbar  every scroll container (the page when it scrolls, and any element
//            with overflow auto/scroll) is styled: the standard scrollbar-color
//            or scrollbar-width (inherited color included), or a sized
//            ::-webkit-scrollbar. The browser default fails.
//
// Usage:
//   node audit.mjs (--url <url> | --html <file>) [--viewports 375t,1440]
//                  [--geometry rounded|square] [--strict-touch]
//                  [--screenshot <dir>] [--json <file>]
// A viewport suffixed with "t" is emulated as a touch device (coarse pointer).
// --strict-touch turns touch targets under 44x44 from warnings into violations.
// Exit code 0 = pass, 1 = violations, 2 = not tested (usage, page or browser error).
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChromium, browserFailure } from '../lib/browser.mjs';

function fail(msg) { console.error(`surface: ${msg}`); process.exit(2); }

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : undefined; };
const url = opt('url');
const html = opt('html');
if (Boolean(url) === Boolean(html)) fail('usage: node audit.mjs (--url <url> | --html <file>) [--viewports 375t,1440] [--geometry rounded|square] [--strict-touch] [--screenshot <dir>] [--json <file>]');
const geometry = opt('geometry') ?? 'rounded';
if (!['rounded', 'square'].includes(geometry)) fail('--geometry must be "rounded" or "square"');
const target = url ?? pathToFileURL(resolve(html)).href;
try {
  const parsed = new URL(target);
  if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) fail(`unsupported URL protocol "${parsed.protocol}"`);
} catch (e) { fail(`invalid target URL: ${e.message}`); }
const strictTouch = args.includes('--strict-touch');
const viewports = (opt('viewports') ?? '375t,1440').split(',').map((v) => {
  const m = /^(\d+)(t?)$/.exec(v.trim());
  if (!m || Number(m[1]) <= 0) fail(`bad viewport "${v}" — use a positive width, optionally suffixed with t for touch`);
  return { width: Number(m[1]), touch: m[2] === 't' };
});

import { inspect, classify } from '../lib/surface.mjs';
// Browser or page failures are blocked checks (exit 2), never violations (exit 1).
const browser = await launchChromium('surface').catch(browserFailure);
const results = [];
try {
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: 900 }, hasTouch: vp.touch, isMobile: vp.touch });
    const page = await context.newPage();
    await page.goto(target, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 10000 });
    await page.waitForTimeout(250);
    if (opt('screenshot')) {
      mkdirSync(opt('screenshot'), { recursive: true });
      await page.screenshot({ path: resolve(opt('screenshot'), `surface-${vp.width}${vp.touch ? 't' : ''}.png`), fullPage: true });
    }
    const found = await page.evaluate(inspect, { touch: vp.touch, geometry });
    const { violations, warnings } = classify(found, { standalone: true, strictTouch });
    results.push({ viewport: `${vp.width}${vp.touch ? ' touch' : ''}`, violations, warnings, circles: found.circles, coverage: found.coverage });
    await context.close();
  }
} catch (e) {
  await browser.close().catch(() => {});
  fail(`page could not be audited — not tested (${e.message})`);
} finally {
  await browser.close().catch(() => {});
}

const LIMIT = 12;
const list = (items, fmt) => {
  for (const it of items.slice(0, LIMIT)) console.log(fmt(it));
  if (items.length > LIMIT) console.log(`      … ${items.length - LIMIT} more (see --json)`);
};
console.log(`surface audit — ${target} (geometry ${geometry})`);
for (const r of results) {
  console.log(`  @${r.viewport} violations=${r.violations.length} warnings=${r.warnings.length} circles=${r.circles.length}`);
  list(r.violations, (v) => `    FAIL ${v.check} ${v.element} — ${v.detail}`);
  list(r.warnings, (w) => `    warn ${w.element} — ${w.detail}`);
}
const circles = [...new Map(results.flatMap((r) => r.circles).map((c) => [c.element, c])).values()];
if (circles.length) {
  console.log(`  circles (allowed; confirm each is an affordance such as a radio control):`);
  list(circles, (c) => `    ${c.element} — ${c.detail}`);
}
if (opt('json')) writeFileSync(resolve(opt('json')), JSON.stringify({ target, results }, null, 2));
const total = results.reduce((n, r) => n + r.violations.length, 0);
if (total) {
  console.log(`FAIL — ${total} violation${total > 1 ? 's' : ''}. Fix the shared token or component, not the instance.`);
  process.exit(1);
}
console.log(`PASS — ${geometry === 'square' ? 'square geometry' : 'radius scale'}, type floors, 24px targets and styled scrollbars hold at every audited viewport.`);
