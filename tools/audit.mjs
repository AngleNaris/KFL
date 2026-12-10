#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile, writeFile, mkdir, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { launchChromium, getBrowserMeta } from './lib/browser.mjs';
import { inspect, classify } from './lib/surface.mjs';
import { COVERAGE_INIT_SCRIPT, inspectLayout, inspectFocus } from './lib/interaction-probes.mjs';
import { inspectMicroGeometry, classifyMicroGeometry } from './lib/micro-geometry.mjs';
import { captureMicroContactSheet } from './lib/micro-crop.mjs';
import { densityBaselinePath, mergeDensity, validateDensity } from './lib/manifest.mjs';
import { densityScrollStamp, inspectDensity } from './lib/density-dom.mjs';
import { classifyDensity } from './lib/density.mjs';
import { MAX_SOURCE_PIXELS, measurePixels } from './lib/density-pixels.mjs';
import { ACTIONS, ASSERTIONS, DISPOSITIONS, auditSchema } from './lib/audit-contract.mjs';
import { actionSnapshot, advisorySummary, collectInteractionInventory, installInteractionEvidence, interactionMatrix, selectedPaintDrift } from './lib/audit-evidence.mjs';

const PROBE_ORDER = ['overflow-occlusion', 'action-hierarchy', 'micro-geometry', 'surface', 'focus'];
const TRIGGER_ACTIONS = new Set(Object.keys(ACTIONS).filter(a => a !== 'wait'));
const MATRIX_ACTIONS = new Set(['click', 'hover', 'fill', 'focus']);
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'file:']);
const ALLOWED_DISPOSITIONS = new Set(DISPOSITIONS);

const report = { schemaVersion: 2, exitCode: 0, summary: { baselineWarnings: [], advisories: [] }, interactionCoverage: [], states: [], diagnostic: null };
const interactionSamples = [];
const selectionSamples = [];

function requireInput(condition, message) {
  if (!condition) throw new Error(message);
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;
const normCompare = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

function isPathInside(rootPath, candidatePath) {
  const rRoot = normCompare(resolve(rootPath));
  const rCand = normCompare(resolve(candidatePath));
  const rel = relative(rRoot, rCand);
  return rel !== '' && rel !== '.' && !rel.startsWith('..') && !isAbsolute(rel);
}

async function resolveSafeRoot(dirPath) {
  const abs = resolve(dirPath);
  const tail = [];
  let cur = abs;
  while (true) {
    try {
      const st = await lstat(cur);
      requireInput(st.isDirectory() || st.isSymbolicLink(), `Root path is not a directory: ${abs}`);
      const realAnc = await realpath(cur);
      const realAncStat = await lstat(realAnc);
      requireInput(realAncStat.isDirectory(), `Root path is not a directory: ${abs}`);
      return { abs, real: tail.length ? join(realAnc, ...tail) : realAnc };
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      const parent = dirname(cur);
      if (parent === cur) throw new Error(`Cannot resolve root directory: ${abs}`);
      tail.unshift(relative(parent, cur));
      cur = parent;
    }
  }
}

async function assertNoSymlinkSegments(baseAbs, baseReal, relPath, { allowExisting = true } = {}) {
  const segments = relPath.split(/[/\\]+/).filter(Boolean);
  requireInput(segments.length > 0, `Invalid empty relative path under ${baseAbs}`);
  let cur = baseAbs;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    requireInput(seg !== '.' && seg !== '..', `Unsafe path segment "${seg}"`);
    cur = join(cur, seg);
    let st;
    try {
      st = await lstat(cur);
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    requireInput(!st.isSymbolicLink(), `Path traverses symbolic link: ${cur}`);
    const curReal = await realpath(cur);
    requireInput(isPathInside(baseReal, curReal), `Resolved path escapes allowed root: ${cur}`);
    const isLast = i === segments.length - 1;
    if (!isLast) {
      requireInput(st.isDirectory(), `Path component is not a directory: ${cur}`);
    } else {
      requireInput(!st.isDirectory(), `Target file path is a directory: ${cur}`);
      if (!allowExisting) {
        throw new Error(`Refusing to overwrite existing file without --allow-overwrite: ${cur}`);
      }
    }
  }
}

async function validateRoute(rawRoute, baseUrl, htmlRoot) {
  requireInput(isNonEmptyString(rawRoute), 'Route must be a non-empty string');
  let parsed;
  try {
    parsed = new URL(rawRoute, baseUrl);
  } catch (e) {
    throw new Error(`Invalid route "${rawRoute}": ${e.message}`);
  }
  requireInput(ALLOWED_PROTOCOLS.has(parsed.protocol), `Disallowed route protocol "${parsed.protocol}" (allowed: http:, https:, file:)`);
  if (parsed.protocol === 'file:') {
    requireInput(
      parsed.hostname === '' || parsed.hostname.toLowerCase() === 'localhost',
      `Remote file:// host is not allowed: ${parsed.href}`,
    );
    const cleanFileUrl = new URL(parsed.href);
    cleanFileUrl.search = '';
    cleanFileUrl.hash = '';
    const filePath = fileURLToPath(cleanFileUrl);
    requireInput(
      isPathInside(htmlRoot.abs, filePath),
      `file:// route escapes allowed --html-root (${htmlRoot.abs}): ${filePath}`,
    );
    const rel = relative(htmlRoot.abs, filePath);
    await assertNoSymlinkSegments(htmlRoot.abs, htmlRoot.real, rel, { allowExisting: true });
  }
  return parsed.href;
}

async function validateScreenshotPath(rawPath, outputRoot, allowOverwrite) {
  requireInput(isNonEmptyString(rawPath), 'Invalid screenshot path');
  requireInput(!rawPath.includes('\0'), 'Screenshot path contains NUL byte');
  requireInput(
    !isAbsolute(rawPath) && !/^[/\\]/.test(rawPath) && !/^[a-zA-Z]:/.test(rawPath),
    `Screenshot path must be relative to --output-root: ${rawPath}`,
  );
  const destAbs = resolve(outputRoot.abs, rawPath);
  requireInput(
    isPathInside(outputRoot.abs, destAbs),
    `Screenshot path escapes allowed --output-root (${outputRoot.abs}): ${rawPath}`,
  );
  const rel = relative(outputRoot.abs, destAbs);
  await assertNoSymlinkSegments(outputRoot.abs, outputRoot.real, rel, { allowExisting: allowOverwrite });
  return { abs: destAbs, rel };
}

function validateExemptions(list, scopeName) {
  if (list === undefined) return [];
  requireInput(Array.isArray(list), `${scopeName}.exemptions must be an array`);
  return list.map((ex, i) => {
    requireInput(ex && typeof ex === 'object', `Invalid exemption at ${scopeName}.exemptions[${i}]`);
    requireInput(isNonEmptyString(ex.reason), `Exemption at ${scopeName}.exemptions[${i}] requires a non-empty reason`);
    requireInput(
      isNonEmptyString(ex.rule) || isNonEmptyString(ex.check),
      `Exemption at ${scopeName}.exemptions[${i}] requires rule and/or check`,
    );
    const disposition = ex.disposition ?? 'intentional-choice';
    requireInput(
      ALLOWED_DISPOSITIONS.has(disposition),
      `Invalid exemption disposition "${disposition}" at ${scopeName}.exemptions[${i}]`,
    );
    return {
      rule: isNonEmptyString(ex.rule) ? ex.rule.trim() : null,
      check: isNonEmptyString(ex.check) ? ex.check.trim() : null,
      component: isNonEmptyString(ex.component) ? ex.component.trim() : null,
      selector: isNonEmptyString(ex.selector) ? ex.selector.trim() : null,
      reason: ex.reason.trim(),
      approvedBy: isNonEmptyString(ex.approvedBy) ? ex.approvedBy.trim() : null,
      disposition,
      scope: scopeName,
    };
  });
}

function validateAdoptedRules(list, label) {
  if (list === undefined) return [];
  requireInput(Array.isArray(list), `${label} must be an array of rule/check strings`);
  return list.map((r) => {
    requireInput(isNonEmptyString(r), `${label} entries must be non-empty strings`);
    return r.trim();
  });
}

function validateViewport(vp) {
  requireInput(
    vp && ['width', 'height'].every((k) => Number.isSafeInteger(vp[k]) && vp[k] > 0),
    'Invalid viewport (width and height must be positive integers)',
  );
  return {
    width: vp.width,
    height: vp.height,
    ...(isNonEmptyString(vp.label) ? { label: vp.label.trim() } : {}),
  };
}

function validateMicroTargets(val, label) {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string') {
    requireInput(isNonEmptyString(val), `${label} must be a non-empty CSS selector string or array of selectors`);
    return [val.trim()];
  }
  requireInput(Array.isArray(val) && val.length > 0, `${label} must be a non-empty CSS selector string or array of selectors`);
  return val.map((s) => {
    requireInput(isNonEmptyString(s), `${label} entries must be non-empty CSS selector strings`);
    return s.trim();
  });
}

function validateState(state, interaction) {
  requireInput(isNonEmptyString(state.name) && isNonEmptyString(state.route), 'Each state needs name and route');
  validateViewport(state.viewport);
  requireInput(['rounded', 'square'].includes(state.geometry), `Invalid geometry "${state.geometry}"`);
  requireInput(state.theme === null || isNonEmptyString(state.theme), 'Invalid theme');
  requireInput(state.scopeSelector === null || isNonEmptyString(state.scopeSelector), 'Invalid scopeSelector');
  requireInput(state.modalSelector === null || isNonEmptyString(state.modalSelector), 'Invalid modalSelector');
  requireInput(Array.isArray(state.actions) && Array.isArray(state.assertions), 'Expected actions and assertions arrays');
  requireInput(!interaction || state.assertions.length > 0, 'Each manifest state needs at least one observable assertion');
  requireInput(state.screenshot === undefined || isNonEmptyString(state.screenshot), 'Invalid screenshot path');
  requireInput(state.microCrops === undefined || isNonEmptyString(state.microCrops), 'Invalid microCrops path');
  if (state.microPad !== undefined) {
    requireInput(
      Number.isSafeInteger(state.microPad) && state.microPad >= 4 && state.microPad <= 96,
      'microPad must be an integer in [4, 96]',
    );
  }
  if (state.microScale !== undefined) {
    requireInput(
      Number.isSafeInteger(state.microScale) && state.microScale >= 2 && state.microScale <= 4,
      'microScale must be an integer in [2, 4]',
    );
  }
  if (state.assertionTimeoutMs !== undefined) {
    requireInput(
      Number.isSafeInteger(state.assertionTimeoutMs) && state.assertionTimeoutMs >= 50 && state.assertionTimeoutMs <= 15000,
      'assertionTimeoutMs must be an integer in [50, 15000]',
    );
  }
  for (const a of state.actions) {
    requireInput(a && Object.hasOwn(ACTIONS, a.type), 'Unknown action ' + a?.type);
    for (const [field, raw] of Object.entries(ACTIONS[a.type])) {
      const optional = raw.endsWith('?');
      const type = optional ? raw.slice(0, -1) : raw;
      if (optional && a[field] === undefined) continue;
      requireInput(({ selector: isNonEmptyString, string: v => typeof v === 'string', number: Number.isFinite })[type](a[field]),
        `${a.type} needs valid ${field} (${type})`);
    }
  }
  const hasTriggerAction = state.actions.some((a) => TRIGGER_ACTIONS.has(a.type));
  if (state.kind !== undefined) {
    requireInput(['initial', 'interaction'].includes(state.kind), `Invalid state kind "${state.kind}" (expected "initial" or "interaction")`);
    if (state.kind === 'interaction') {
      requireInput(
        hasTriggerAction,
        `Interaction state "${state.name}" requires at least one real trigger action (${[...TRIGGER_ACTIONS].join(', ')})`,
      );
    } else if (state.kind === 'initial') {
      requireInput(
        !hasTriggerAction,
        `Static initial state "${state.name}" must not contain trigger actions; declare kind: "interaction" instead`,
      );
    }
  } else {
    state.kind = hasTriggerAction ? 'interaction' : 'initial';
  }
  for (const a of state.assertions) {
    requireInput(
      a && isNonEmptyString(a.selector) && Object.hasOwn(ASSERTIONS, a.type),
      'Invalid assertion',
    );
    if (ASSERTIONS[a.type] === 'string') requireInput(typeof a.equals === 'string', 'Expected string equals');
    if (ASSERTIONS[a.type] === 'count') requireInput(Number.isSafeInteger(a.equals) && a.equals >= 0, 'Expected non-negative integer count');
    if (a.timeoutMs !== undefined) {
      requireInput(
        Number.isSafeInteger(a.timeoutMs) && a.timeoutMs >= 50 && a.timeoutMs <= 15000,
        'Assertion timeoutMs must be an integer in [50, 15000]',
      );
    }
  }
}

function applyExemptions(items, exemptions, componentName) {
  const remaining = [];
  const exempted = [];
  for (const item of items) {
    const match = exemptions.find((ex) => {
      if (ex.component && ex.component !== componentName) return false;
      if (ex.rule && ex.rule !== item.ruleId) return false;
      if (ex.check && ex.check !== item.check) return false;
      if (ex.selector && !(typeof item.element === 'string' && item.element.includes(ex.selector))) return false;
      return true;
    });
    if (match) {
      exempted.push({
        ...item,
        exemption: {
          reason: match.reason,
          disposition: match.disposition,
          ...(match.approvedBy ? { approvedBy: match.approvedBy } : {}),
          scope: match.scope,
          matchedBy: [
            match.rule && 'rule',
            match.check && 'check',
            match.component && 'component',
            match.selector && 'selector',
          ]
            .filter(Boolean)
            .join('+'),
        },
      });
    } else {
      remaining.push(item);
    }
  }
  return { remaining, exempted };
}

function mergeCoverage(probeList, scopeSelector) {
  let scannedElements = 0;
  let shadowRootsScanned = 0;
  let framesScanned = 0;
  const uncoveredMap = new Map();
  let counted = 0;

  for (const cov of probeList) {
    if (!cov) continue;
    counted++;
    scannedElements = Math.max(scannedElements, cov.scannedElements ?? 0);
    shadowRootsScanned = Math.max(shadowRootsScanned, cov.shadowRootsScanned ?? 0);
    framesScanned = Math.max(framesScanned, cov.framesScanned ?? 0);
    for (const u of cov.uncoveredSurfaces ?? []) {
      const key = `${u.kind}|${u.element}`;
      if (!uncoveredMap.has(key)) uncoveredMap.set(key, u);
    }
  }
  const uncoveredSurfaces = [...uncoveredMap.values()];
  return {
    scopeSelector: scopeSelector ?? null,
    scannedElements,
    shadowRootsScanned,
    framesScanned,
    uncoveredSurfaces,
    complete: counted > 0 && scannedElements > 0 && uncoveredSurfaces.length === 0,
  };
}

function colorSchemeForTheme(theme) {
  if (!theme) return undefined;
  const t = theme.toLowerCase();
  if (t === 'dark' || t.includes('dark')) return 'dark';
  if (t === 'light' || t.includes('light')) return 'light';
  return undefined;
}

async function act(page, a) {
  const el = a.selector && page.locator(a.selector);
  switch (a.type) {
    case 'click':
      return el.click();
    case 'fill':
      return el.fill(a.value);
    case 'hover':
      return el.hover();
    case 'focus':
      await el.focus();
      if (!(await el.evaluate(node => node.matches(':focus-within')))) throw Error('Focus did not reach the locator target');
      return;
    case 'key':
      return el ? el.press(a.key) : page.keyboard.press(a.key);
    case 'drag':
      return el.dragTo(page.locator(a.to));
    case 'wheel':
      if (el) await el.hover();
      return page.mouse.wheel(a.dx ?? 0, a.dy);
    case 'wait':
      return el.waitFor({ state: 'visible' });
  }
}

async function observe(page, a, defaultTimeoutMs) {
  const el = page.locator(a.selector);
  const timeoutMs = a.timeoutMs ?? defaultTimeoutMs ?? 2500;
  if (a.type === 'visible' || a.type === 'hidden') {
    await el.waitFor({ state: a.type, timeout: timeoutMs });
    return { pass: true, detail: '' };
  }

  // Bounded polling retry for async text/value/count updates (React/Vue/debounced renders).
  const deadline = Date.now() + timeoutMs;
  let lastActual = undefined;
  let lastError = '';
  while (true) {
    const remaining = Math.max(50, deadline - Date.now());
    try {
      if (a.type === 'text') {
        lastActual = (await el.innerText({ timeout: Math.min(400, remaining) })).trim();
        if (lastActual === a.equals) return { pass: true, detail: '' };
      } else if (a.type === 'value') {
        lastActual = await el.inputValue({ timeout: Math.min(400, remaining) });
        if (lastActual === a.equals) return { pass: true, detail: '' };
      } else if (a.type === 'count') {
        lastActual = await el.count();
        if (lastActual === a.equals) return { pass: true, detail: '' };
      }
      lastError = '';
    } catch (e) {
      if (page.isClosed()) throw e;
      lastError = e.message;
    }
    if (Date.now() >= deadline) {
      const detail = lastError
        ? lastError
        : `Expected ${a.type} === ${JSON.stringify(a.equals)}, got ${JSON.stringify(lastActual)}`;
      return { pass: false, detail };
    }
    await page.waitForTimeout(Math.min(50, Math.max(10, deadline - Date.now())));
  }
}

async function runProbe(page, name, state, componentName, densityExtras, selectionSample) {
  let rawViolations = [];
  let rawAdvisories = [];
  let rawExempted = [];
  let coverage = null;
  let scopeMissing = false;

  if (name === 'surface') {
    const found = await page.evaluate(inspect, {
      touch: false,
      geometry: state.geometry,
      scopeSelector: state.scopeSelector,
      modalSelector: state.modalSelector,
      ...(densityExtras ? { densityTargetSize: state.adoptedRules.includes('DEN-4b-48') ? 48 : 24 } : {}),
    });
    scopeMissing = Boolean(found.scopeMissing);
    coverage = found.coverage;
    if (!scopeMissing) {
      const classified = classify(found, {
        standalone: false,
        strictTouch: false,
        adoptedRules: state.adoptedRules,
      });
      rawViolations = classified.violations;
      rawAdvisories = classified.advisories;
      if (densityExtras) densityExtras.targetStats = found.targetStats;
      if (selectionSample) selectionSample.paint = found.selectedPaint;
    }
  } else if (name === 'micro-geometry') {
    const found = await page.evaluate(inspectMicroGeometry, {
      scopeSelector: state.scopeSelector,
      modalSelector: state.modalSelector,
    });
    scopeMissing = Boolean(found.scopeMissing);
    coverage = found.coverage;
    if (!scopeMissing) {
      const classified = classifyMicroGeometry(found, {
        adoptedRules: state.adoptedRules,
      });
      rawViolations = classified.violations;
      rawAdvisories = classified.advisories;
    }
  } else if (name === 'focus') {
    const res = await inspectFocus(page, {
      scopeSelector: state.scopeSelector,
      modalSelector: state.modalSelector,
    });
    scopeMissing = Boolean(res.scopeMissing);
    coverage = res.coverage;
    rawViolations = res.findings ?? [];
  } else {
    const res = await page.evaluate(inspectLayout, {
      probe: name,
      scopeSelector: state.scopeSelector,
      modalSelector: state.modalSelector,
      ...(densityExtras && name === 'action-hierarchy' ? { density: true } : {}),
    });
    scopeMissing = Boolean(res.scopeMissing);
    coverage = res.coverage;
    rawViolations = res.findings ?? [];
    rawExempted = res.exempted ?? [];
    if (densityExtras && name === 'action-hierarchy') densityExtras.regions = res.regions;
  }

  if (scopeMissing) {
    return {
      exitCode: 2,
      violations: [],
      advisories: [],
      exempted: [],
      coverage,
      diagnostic: `scopeSelector "${state.scopeSelector}" matched 0 elements`,
    };
  }

  const vSplit = applyExemptions(rawViolations, state.exemptions, componentName);
  const aSplit = applyExemptions(rawAdvisories, state.exemptions, componentName);
  const exempted = [...rawExempted, ...vSplit.exempted, ...aSplit.exempted];
  if (densityExtras && name === 'surface') {
    const type = f => f.check === 'type-floor';
    densityExtras.typeHits = [...rawViolations, ...rawAdvisories].filter(type);
    densityExtras.adoptedTypeHits = vSplit.remaining.filter(type);
  }

  return {
    exitCode: Number(vSplit.remaining.length > 0),
    violations: vSplit.remaining,
    advisories: aSplit.remaining,
    exempted,
    coverage,
  };
}

let browser;
try {
  const { values: o } = parseArgs({
    options: {
      ...Object.fromEntries(
        [
          'manifest',
          'html',
          'url',
          'probe',
          'width',
          'height',
          'geometry',
          'theme',
          'scope',
          'output-root',
          'html-root',
          'adopt-rules',
          'micro-crops',
          'micro-targets',
          'micro-pad',
          'micro-scale',
          'density-baseline',
          'density-max-pixels',
          'only-state',
        ].map((k) => [k, { type: 'string' }]),
      ),
      'allow-overwrite': { type: 'boolean', default: false },
      density: { type: 'boolean' },
      'density-bezel-contour': { type: 'boolean' },
      'print-schema': { type: 'boolean' },
    },
  });

  if (o['print-schema']) {
    console.log(JSON.stringify(auditSchema(MAX_SOURCE_PIXELS), null, 2));
    process.exit(0);
  }
  const interaction = Boolean(o.manifest);
  const onlyState = o['only-state'];
  if (onlyState !== undefined) report.summary.onlyState = onlyState;
  const selected = o.probe ?? (interaction ? 'interaction' : 'all');
  const allowOverwrite = Boolean(o['allow-overwrite']);
  requireInput([o.manifest, o.html, o.url].filter(Boolean).length === 1, 'Supply exactly one of --manifest, --html, --url');
  requireInput(onlyState === undefined || (interaction && isNonEmptyString(onlyState)), '--only-state requires --manifest and a state name');
  requireInput(
    interaction ? selected === 'interaction' : [...PROBE_ORDER, 'all', 'density'].includes(selected),
    'Invalid probe or missing manifest',
  );

  const cliAdoptedRules = o['adopt-rules']
    ? o['adopt-rules']
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const cliMicroPad = o['micro-pad'] !== undefined ? Number(o['micro-pad']) : undefined;
  const cliMicroScale = o['micro-scale'] !== undefined ? Number(o['micro-scale']) : undefined;
  const cliMicroTargets = validateMicroTargets(o['micro-targets'], '--micro-targets');
  const densityEnabled = o.density || selected === 'density';
  const cliDensity = validateDensity(densityEnabled || o['density-baseline'] !== undefined ||
    o['density-max-pixels'] !== undefined || o['density-bezel-contour'] ? {
      ...(o['density-baseline'] !== undefined ? { baseline: o['density-baseline'] } : {}),
      ...(o['density-max-pixels'] !== undefined ? { maxPixels: Number(o['density-max-pixels']) } : {}),
      ...(o['density-bezel-contour'] ? { bezelContour: true } : {}),
    } : undefined, 'CLI density', MAX_SOURCE_PIXELS);

  const manifestAbs = interaction ? resolve(o.manifest) : null;
  const htmlAbs = o.html ? resolve(o.html) : null;
  const base = pathToFileURL(manifestAbs ?? htmlAbs ?? resolve('page.html'));

  const defaultOutputRootDir = manifestAbs ? dirname(manifestAbs) : process.cwd();
  const outputRoot = await resolveSafeRoot(o['output-root'] ?? defaultOutputRootDir);

  const defaultHtmlRootDir = manifestAbs ? dirname(manifestAbs) : htmlAbs ? dirname(htmlAbs) : process.cwd();
  const htmlRoot = await resolveSafeRoot(o['html-root'] ?? defaultHtmlRootDir);

  const spec = interaction
    ? JSON.parse(await readFile(manifestAbs, 'utf8'))
    : {
        components: [
          {
            name: 'page',
            states: [
              {
                name: 'initial',
                kind: 'initial',
                route: o.url ?? pathToFileURL(htmlAbs).href,
                ...(o['micro-crops'] ? { microCrops: o['micro-crops'] } : {}),
                ...(cliMicroTargets ? { microTargets: cliMicroTargets } : {}),
                ...(cliMicroPad !== undefined ? { microPad: cliMicroPad } : {}),
                ...(cliMicroScale !== undefined ? { microScale: cliMicroScale } : {}),
              },
            ],
          },
        ],
      };

  requireInput(Array.isArray(spec.components) && spec.components.length > 0, 'Empty components');
  const specExemptions = validateExemptions(spec.exemptions, 'manifest');
  const specAdoptedRules = validateAdoptedRules(spec.adoptedRules, 'manifest.adoptedRules');
  const specDensity = mergeDensity(cliDensity, validateDensity(spec.density, 'manifest.density', MAX_SOURCE_PIXELS));
  const defaultViewport = spec.viewport
    ? validateViewport(spec.viewport)
    : validateViewport({ width: Number(o.width ?? 1280), height: Number(o.height ?? 900) });

  const jobs = [];
  const captures = new Set();
  const densityBaselines = new Map();
  const selectedDeclarations = new Set();

  for (const component of spec.components) {
    requireInput(isNonEmptyString(component.name) && Array.isArray(component.states) && component.states.length > 0, 'Invalid component');
    const matchesOnly = name => !onlyState || [name, `${component.name}/${name}`].includes(onlyState);
    const potentiallySelected = input => matchesOnly(input.name) ||
      [`${input.name}@`, `${component.name}/${input.name}@`].some(prefix => onlyState?.startsWith(prefix));
    if (!component.states.some(potentiallySelected)) continue;
    const compExemptions = validateExemptions(component.exemptions, `component:${component.name}`);
    const compAdoptedRules = validateAdoptedRules(component.adoptedRules, `component:${component.name}.adoptedRules`);
    const compDensity = mergeDensity(specDensity, validateDensity(component.density, `component:${component.name}.density`, MAX_SOURCE_PIXELS));

    for (const input of component.states) {
      if (!potentiallySelected(input)) continue;
      const stateExemptions = validateExemptions(input.exemptions, `state:${component.name}/${input.name ?? 'unnamed'}`);
      const stateAdoptedRules = validateAdoptedRules(input.adoptedRules, `state:${component.name}/${input.name ?? 'unnamed'}.adoptedRules`);
      const resolvedDensity = mergeDensity(compDensity, validateDensity(input.density, `state:${component.name}/${input.name ?? 'unnamed'}.density`, MAX_SOURCE_PIXELS));
      const density = resolvedDensity && {
        pageType: null, product: null, fixture: null, bezelContour: false, contentUnits: [], keyTasks: [],
        ...resolvedDensity,
        maxPixels: Math.min(cliDensity?.maxPixels ?? MAX_SOURCE_PIXELS, resolvedDensity.maxPixels ?? MAX_SOURCE_PIXELS),
      };

      const viewportsList = Array.isArray(input.viewports)
        ? input.viewports
        : input.viewport
          ? [input.viewport]
          : Array.isArray(component.viewports)
            ? component.viewports
            : component.viewport
              ? [component.viewport]
              : [defaultViewport];
      requireInput(viewportsList.length > 0, 'State viewports array cannot be empty');

      const themesList = Array.isArray(input.themes)
        ? input.themes
        : input.theme !== undefined
          ? [input.theme]
          : Array.isArray(component.themes)
            ? component.themes
            : component.theme !== undefined
              ? [component.theme]
              : spec.theme !== undefined
                ? [spec.theme]
                : o.theme !== undefined
                  ? [o.theme]
                  : [null];
      requireInput(themesList.length > 0, 'State themes array cannot be empty');

      const multiExpand = viewportsList.length > 1 || themesList.length > 1;
      for (const vpRaw of viewportsList) {
        const vp = validateViewport(vpRaw);
        const vpTag = vp.label ?? `${vp.width}x${vp.height}`;
        for (const theme of themesList) {
          const stateName = multiExpand
            ? `${input.name}@${vpTag}${theme ? `-${theme}` : ''}`
            : input.name;
          if (!matchesOnly(input.name) && !matchesOnly(stateName)) continue;
          selectedDeclarations.add(input);
          requireInput(!onlyState || selectedDeclarations.size === 1,
            `Ambiguous --only-state "${onlyState}"; qualify it as component/state (state names must be unique within that component)`);
          if (density?.baseline && !densityBaselines.has(density.baseline)) {
            requireInput(interaction, 'A density baseline requires an interaction manifest with a product identity');
            const file = densityBaselinePath(dirname(manifestAbs), density.baseline);
            const baseReport = JSON.parse(await readFile(file, 'utf8'));
            requireInput(baseReport?.schemaVersion === 2 && Array.isArray(baseReport.states) &&
              baseReport.states.every(r => r && typeof r === 'object'), 'Density baseline must be an audit Report v2');
            densityBaselines.set(density.baseline, baseReport);
          }
          let screenshotRaw = input.screenshot;
          if (!interaction && density && screenshotRaw === undefined) screenshotRaw = 'density.png';
          if (typeof screenshotRaw === 'string') {
            screenshotRaw = screenshotRaw
              .replace(/\{viewport\}/g, vpTag)
              .replace(/\{theme\}/g, theme ?? 'default');
          }
          let microCropsRaw = input.microCrops;
          if (typeof microCropsRaw === 'string') {
            microCropsRaw = microCropsRaw
              .replace(/\{viewport\}/g, vpTag)
              .replace(/\{theme\}/g, theme ?? 'default');
          }
          const rawMicroTargets =
            input.microTargets ?? component.microTargets ?? spec.microTargets ?? cliMicroTargets ?? null;
          const microTargets = rawMicroTargets ? validateMicroTargets(rawMicroTargets, `state:${component.name}/${input.name ?? 'unnamed'}.microTargets`) : null;
          const state = {
            actions: [],
            assertions: [],
            geometry: input.geometry ?? component.geometry ?? spec.geometry ?? o.geometry ?? 'rounded',
            scopeSelector: input.scopeSelector ?? component.scopeSelector ?? spec.scopeSelector ?? o.scope ?? null,
            modalSelector: input.modalSelector ?? component.modalSelector ?? spec.modalSelector ?? null,
            ...input,
            name: stateName,
            viewport: vp,
            theme: theme ?? null,
            screenshot: screenshotRaw,
            microCrops: microCropsRaw,
            microTargets,
            microPad: input.microPad ?? component.microPad ?? spec.microPad ?? cliMicroPad ?? 24,
            microScale: input.microScale ?? component.microScale ?? spec.microScale ?? cliMicroScale ?? 3,
            assertionTimeoutMs: input.assertionTimeoutMs ?? component.assertionTimeoutMs ?? spec.assertionTimeoutMs,
            exemptions: [...specExemptions, ...compExemptions, ...stateExemptions],
            adoptedRules: [...new Set([...cliAdoptedRules, ...specAdoptedRules, ...compAdoptedRules, ...stateAdoptedRules])],
            density,
            densityRoute: input.route,
          };
          validateState(state, interaction);
          state.route = await validateRoute(state.route, base, htmlRoot);
          if (state.screenshot) {
            const safeShot = await validateScreenshotPath(state.screenshot, outputRoot, allowOverwrite);
            const key = normCompare(safeShot.abs);
            requireInput(!captures.has(key), 'Duplicate screenshot destination: ' + safeShot.abs);
            captures.add(key);
            state.screenshotSafe = safeShot;
          }
          if (state.microCrops) {
            const safeCrop = await validateScreenshotPath(state.microCrops, outputRoot, allowOverwrite);
            const key = normCompare(safeCrop.abs);
            requireInput(!captures.has(key), 'Duplicate microCrops destination: ' + safeCrop.abs);
            captures.add(key);
            state.microCropsSafe = safeCrop;
          }
          jobs.push({ component: component.name, state });
        }
      }
    }
  }

  requireInput(!onlyState || jobs.length > 0, `No state matched --only-state "${onlyState}"`);
  browser = await launchChromium('audit');
  const browserMeta = getBrowserMeta(browser);
  if (browserMeta) {
    report.diagnostic = { browser: browserMeta };
  }

  const probesToRun = PROBE_ORDER.filter((n) => interaction || selected === 'all' || selected === n);

  for (const { component, state } of jobs) {
    const row = {
      component,
      state: state.name,
      kind: state.kind,
      route: state.route,
      viewport: { width: state.viewport.width, height: state.viewport.height },
      geometry: state.geometry,
      theme: state.theme,
      scopeSelector: state.scopeSelector,
      exitCode: 0,
      actions: [],
      assertionCount: 0,
      assertions: [],
      screenshot: null,
      microCrops: null,
      coverage: {
        scopeSelector: state.scopeSelector,
        scannedElements: 0,
        shadowRootsScanned: 0,
        framesScanned: 0,
        uncoveredSurfaces: [],
        complete: false,
      },
      probes: {},
      violations: [],
    };
    report.states.push(row);

    const colorScheme = colorSchemeForTheme(state.theme);
    const ctx = await browser.newContext({
      viewport: { width: state.viewport.width, height: state.viewport.height },
      ...(colorScheme ? { colorScheme } : {}),
    });
    let expired = false;
    const deadline = setTimeout(() => {
      expired = true;
      void ctx.close().catch(() => {});
    }, 60000);

    try {
      await ctx.addInitScript(COVERAGE_INIT_SCRIPT);
      await ctx.addInitScript(installInteractionEvidence);
      const page = await ctx.newPage();
      page.setDefaultTimeout(4000);
      const response = await page.goto(state.route, { timeout: 15000 });
      requireInput(!response || response.ok(), 'Page returned HTTP ' + response?.status());
      await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 10000 });
      // Make coverage available even when a state action fails before a screenshot.
      const sample = { row, inventory: [], actions: [] };
      interactionSamples.push(sample);
      const inventory = async (captured = false) => {
        sample.inventory.push(...await collectInteractionInventory(page, state.scopeSelector, captured));
      };
      if (state.actions.length) await inventory();

      for (const [i, a] of state.actions.entries()) {
        const before = await actionSnapshot(page, a.selector, { resetPointer: true });
        try {
          await act(page, a);
          row.actions.push({ index: i, type: a.type, pass: true });
          if (MATRIX_ACTIONS.has(a.type)) {
            const element = before.matchCount === 1 && before.matches[0].control;
            if (element) sample.actions.push({ element, type: a.type });
          }
        } catch (e) {
          if (page.isClosed()) throw e;
          const after = await actionSnapshot(page, a.selector);
          const changes = Object.keys(after).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
          const diagnostic = { selector: a.selector ?? null, ...(a.to ? { destinationSelector: a.to } : {}),
            coordinateBasis: 'Frame viewport CSS px. candidatePoint estimates the hit point; pointerDown records a dispatched pointer event only.',
            before, after, changes };
          if (a.to) diagnostic.destination = await actionSnapshot(page, a.to);
          row.actions.push({ index: i, type: a.type, pass: false, diagnostic });
          console.error(`[KFL] ${component}/${state.name} action ${i + 1} (${a.type}) failed: ${e.message}\n${JSON.stringify(diagnostic)}`);
          row.violations.push({
            check: 'action-failed',
            ruleId: 'VER-1',
            level: 'required',
            index: i,
            detail: e.message,
          });
          break;
        }
        if (i < state.actions.length - 1) await inventory();
      }

      if (!row.violations.length) {
        for (const a of state.assertions) {
          let pass = false;
          let detail = '';
          try {
            const res = await observe(page, a, state.assertionTimeoutMs);
            pass = res.pass;
            detail = res.detail;
          } catch (e) {
            if (page.isClosed()) throw e;
            detail = e.message;
          }
          row.assertionCount++;
          row.assertions.push({ ...a, pass });
          if (!pass) {
            row.violations.push({
              check: 'assertion-failed',
              ruleId: 'VER-1',
              level: 'required',
              element: a.selector,
              detail: detail || JSON.stringify(a),
            });
          }
        }

        let captureBytes, scrollBefore, scrollStamp, scrollMismatch = false, dom;
        const densityExtras = state.density ? {} : null;
        if (state.density) scrollBefore = await page.evaluate(densityScrollStamp);
        if (state.screenshotSafe) {
          const { abs: shotPath, rel: shotRel } = state.screenshotSafe;
          await mkdir(dirname(shotPath), { recursive: true });
          // Re-verify symlink & overwrite invariants right before atomic write.
          await assertNoSymlinkSegments(outputRoot.abs, outputRoot.real, shotRel, { allowExisting: allowOverwrite });
          const bytes = await page.screenshot({ type: 'png', ...(state.density ? { scale: 'css' } : {}) });
          await writeFile(shotPath, bytes, { flag: allowOverwrite ? 'w' : 'wx' });
          row.screenshot = {
            path: shotPath,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          };
          if (state.density) captureBytes = bytes;
        }
        await inventory(Boolean(row.screenshot));

        if (state.density) {
          dom = await page.evaluate(inspectDensity, {
            density: state.density, scopeSelector: state.scopeSelector, modalSelector: state.modalSelector,
          });
          scrollStamp = await page.evaluate(densityScrollStamp);
          scrollMismatch = !scrollBefore || !scrollStamp || JSON.stringify(scrollBefore) !== JSON.stringify(scrollStamp);
        }

        const probeCoverages = [];
        const preCropProbes = probesToRun.filter((n) => n !== 'surface' && n !== 'focus');
        const postCropProbes = probesToRun.filter((n) => n === 'surface' || n === 'focus');

        for (const name of preCropProbes) {
          const probeRes = await runProbe(page, name, state, component, densityExtras);
          row.probes[name] = probeRes;
          if (probeRes.coverage) probeCoverages.push(probeRes.coverage);
        }

        if (state.microCropsSafe) {
          const { abs: cropPath, rel: cropRel } = state.microCropsSafe;
          await mkdir(dirname(cropPath), { recursive: true });
          await assertNoSymlinkSegments(outputRoot.abs, outputRoot.real, cropRel, { allowExisting: allowOverwrite });
          const sheet = await captureMicroContactSheet(browser, page, {
            scopeSelector: state.scopeSelector,
            modalSelector: state.modalSelector,
            targetSelectors: state.microTargets,
            paddingPx: state.microPad,
            scale: state.microScale,
            microResult: row.probes['micro-geometry'] ?? null,
            sourceLabel: `${component}/${state.name}`,
            viewport: state.viewport,
          });
          await writeFile(cropPath, sheet.bytes, { flag: allowOverwrite ? 'w' : 'wx' });
          row.microCrops = {
            path: cropPath,
            sha256: createHash('sha256').update(sheet.bytes).digest('hex'),
            scale: sheet.scale,
            paddingPx: sheet.paddingPx,
            targetCount: sheet.targetCount,
            targets: sheet.targets,
          };
        }

        for (const name of postCropProbes) {
          const selectionSample = name === 'surface' ? { row, state, paint: [] } : null;
          const probeRes = await runProbe(page, name, state, component, densityExtras, selectionSample);
          if (selectionSample?.paint.length) selectionSamples.push(selectionSample);
          row.probes[name] = probeRes;
          if (probeRes.coverage) probeCoverages.push(probeRes.coverage);
        }
        if (state.density) {
          // Standalone density can consume probe observations without adopting their findings.
          for (const name of ['action-hierarchy', 'surface']) {
            const probe = row.probes[name] ?? await runProbe(page, name, state, component, densityExtras);
            densityExtras[name + 'Complete'] = probe.coverage?.complete;
          }
          const started = performance.now();
          const pixels = captureBytes ? measurePixels(captureBytes, state.density) :
            { basis: 'notMeasured', reason: 'no-screenshot', sourcePx: null };
          const pixelMs = captureBytes ? Math.round((performance.now() - started) * 100) / 100 : null;
          const densityResult = classifyDensity({
            density: state.density, dom, pixels, row, state, extras: densityExtras,
            baseline: densityBaselines.get(state.density.baseline), scrollStamp, scrollMismatch, pixelMs,
          });
          const v = applyExemptions(densityResult.violations, state.exemptions, component);
          const a = applyExemptions(densityResult.advisories, state.exemptions, component);
          row.probes.density = {
            ...densityResult, exitCode: Number(v.remaining.length > 0), violations: v.remaining, advisories: a.remaining,
            exempted: [...v.exempted, ...a.exempted], review: a.remaining.filter(f => f.escalation === 'review'),
          };
          if (densityResult.baselineWarning) report.summary.baselineWarnings.push({
            component, state: state.name, ...densityResult.baselineWarning,
          });
          probeCoverages.push(densityResult.coverage);
        }
        row.coverage = mergeCoverage(probeCoverages, state.scopeSelector);
        if (state.density && !row.probes.density.coverage.complete) row.coverage.complete = false;
      }

      const probeExit = Math.max(0, ...Object.values(row.probes).map((p) => p.exitCode));
      row.exitCode = Math.max(Number(row.violations.length > 0), probeExit);
    } catch (e) {
      row.exitCode = 2;
      row.diagnostic = expired ? 'State exceeded 60 seconds' : e.message;
    } finally {
      clearTimeout(deadline);
      await ctx.close().catch(() => {});
    }
    report.exitCode = Math.max(report.exitCode, row.exitCode);
  }
} catch (e) {
  report.exitCode = 2;
  const errDiag = e.diagnostic ?? { message: e.message };
  report.diagnostic = report.diagnostic ? { ...report.diagnostic, ...errDiag } : errDiag;
} finally {
  try {
    await browser?.close();
  } catch (e) {
    report.exitCode = 2;
    report.diagnostic = { ...(report.diagnostic ?? {}), message: e.message };
  }
}

for (const { row, state, finding } of selectedPaintDrift(selectionSamples)) {
  const surface = row.probes.surface;
  const severity = classify({ warnings: [finding] }, { adoptedRules: state.adoptedRules });
  const split = applyExemptions([...severity.violations, ...severity.advisories], state.exemptions, row.component);
  surface.exempted.push(...split.exempted);
  for (const item of split.remaining) {
    if (item.level === 'required') {
      surface.violations.push(item);
      surface.exitCode = 1;
      row.exitCode = Math.max(1, row.exitCode);
      report.exitCode = Math.max(1, report.exitCode);
    } else {
      surface.advisories.push(item);
    }
  }
}
report.summary.advisories = advisorySummary(report.states);
report.interactionCoverage = interactionMatrix(interactionSamples);
for (const warning of report.summary.baselineWarnings) {
  console.error(`[KFL] WARNING ${warning.component}/${warning.state}: ${warning.detail}`);
}
for (const a of report.summary.advisories) {
  console.error(`[KFL] ${a.ruleId} · advisory / ${a.disposition} · ${a.count} finding(s) across ${a.stateCount} state(s)`);
}
for (const group of report.interactionCoverage) {
  if (group.unsampledEnabled || group.inputsWithoutPopulatedScreenshot) {
    console.error(`[KFL] Interaction coverage ${group.route} (${group.viewport.width}×${group.viewport.height}, ${group.theme ?? 'default'}${group.scopeSelector ? ', ' + group.scopeSelector : ''}): ${group.unsampledEnabled}/${group.total} controls enabled but unsampled; ${group.inputsWithoutPopulatedScreenshot} input(s) without a populated screenshot`);
  }
}
console.log(JSON.stringify(report));
process.exitCode = report.exitCode;
