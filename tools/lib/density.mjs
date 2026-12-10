import { createHash } from 'node:crypto';
import { LONG_EDGE, pixelVersion } from './density-pixels.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const RANGES = {
  editor: { contentShare: [0.7, 0.95], chromeShare: [0, 0.15], tier1MaxPerRegion: [1, 5], blockCount: [1, 4] },
  workbench: { contentShare: [0.5, 0.85], chromeShare: [0, 0.30], tier1MaxPerRegion: [5, 16], blockCount: [4, 10] },
  dashboard: { contentShare: [0.55, 0.85], chromeShare: [0, 0.25], tier1MaxPerRegion: [3, 10], blockCount: [3, 9] },
};

// Sweep in X with a covered-length segment tree over compressed Y. Rectangles are already clipped.
export function unionArea(rectangles) {
  if (!rectangles.length) return 0;
  const ys = [...new Set(rectangles.flatMap(r => [r[1], r[3]]))].sort((a, b) => a - b);
  if (ys.length < 2) return 0;
  const indexes = new Map(ys.map((y, i) => [y, i]));
  const events = rectangles.flatMap(([l, t, r, b]) => [[l, indexes.get(t), indexes.get(b), 1], [r, indexes.get(t), indexes.get(b), -1]]);
  events.sort((a, b) => a[0] - b[0]);
  const count = new Int32Array(4 * ys.length), length = new Float64Array(4 * ys.length);
  function add(i, left, right, lo, hi, delta) {
    if (lo <= left && right <= hi) count[i] += delta;
    else {
      const mid = (left + right) >> 1;
      if (lo < mid) add(i * 2, left, mid, lo, hi, delta);
      if (hi > mid) add(i * 2 + 1, mid, right, lo, hi, delta);
    }
    length[i] = count[i] > 0 ? ys[right] - ys[left] : right - left === 1 ? 0 : length[i * 2] + length[i * 2 + 1];
  }
  let area = 0, previous = events[0][0];
  for (const [x, y0, y1, delta] of events) {
    area += (x - previous) * length[1];
    if (y0 < y1) add(1, 0, ys.length - 1, y0, y1, delta);
    previous = x;
  }
  return area;
}

function contentAxis(density, dom, incomplete) {
  if (density.pageType === 'landing' || !density.regions?.content?.length) {
    return { basis: 'notApplicable', reason: density.pageType === 'landing' ? 'landing' : 'no-declared-content-regions' };
  }
  if (!dom?.viewport) return { basis: 'notMeasured', reason: 'dom-unavailable' };
  const [w, h] = dom.viewport, total = w * h;
  const [content, chrome, overlay] = ['content', 'chrome', 'overlay'].map(k => dom.regions[k].map(e => e.r));
  const ca = unionArea(content), cha = unionArea(chrome), ua = unionArea(dom.units);
  const unitsInContent = density.contentUnits.length ? Math.max(0, Math.min(ca, ua, ca + ua - unionArea([...content, ...dom.units]))) : null;
  let sampled = 0;
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const px = (x + 0.5) * w / 16, py = (y + 0.5) * h / 16;
    if (content.some(([l, t, r, b]) => px >= l && px < r && py >= t && py < b)) sampled++;
  }
  const coverageStatus = incomplete || !content.length || unitsInContent === null ? 'partial' : 'measured';
  return {
    basis: coverageStatus, ...(coverageStatus === 'partial' ? { reason: incomplete ? 'dom-coverage' : !content.length ? 'no-visible-declared-content' : 'units-not-declared' } : {}),
    densityBasis: dom.modalShare > 0.4 ? 'modal-active' : dom.modalShare > 0 ? 'modal-present' : 'viewport',
    modalShare: dom.modalShare, contentShare: ca / total, chromeShare: cha / total, overlayShare: unionArea(overlay) / total,
    unitCoverage: unitsInContent === null ? null : unitsInContent / total,
    contentToChrome: cha && unitsInContent !== null ? unitsInContent / cha : null,
    unitCount: density.contentUnits.length ? dom.units.length : null, blockCount: dom.blockCount,
    quantizationNote: { grid: '16x16-center', gridMinusExact: sampled / 256 - ca / total },
  };
}

function hotspotRegions(pixels, dom) {
  if (!dom?.regions || !pixels.hotspots || !dom.viewport) return pixels.hotspots;
  return pixels.hotspots.map(t => {
    const x = (t.x + t.width / 2) * dom.viewport[0] / pixels.normalizedPx[0];
    const y = (t.y + t.height / 2) * dom.viewport[1] / pixels.normalizedPx[1];
    const regions = Object.entries(dom.regions).flatMap(([kind, regions]) => regions.flatMap(({ r: [l, top, r, b], selectors }) =>
      x >= l && x < r && y >= top && y < b ? selectors.map(s => kind + ':' + s) : []));
    return { ...t, regions: [...new Set(regions)] };
  });
}

const realDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const have = (...values) => values.every(Number.isFinite);
const within = (a, b, tolerance) => have(a, b) && Math.abs(a - b) <= tolerance;
const hasCrowding = p => p?.basis === 'measured' && have(p.contourDensity, p.contourCongestion, p.hotP90, p.uniformShare);

export function compareDensity(before, after, { deltaScale = 0.25 } = {}) {
  const a = before?.axes, b = after.axes;
  if (!before || !after.evidence.captureKey || before.evidence?.captureKey !== after.evidence.captureKey ||
      !realDigest(before.evidence?.screenshotSha256) || !realDigest(after.evidence.screenshotSha256) ||
      before.basis !== after.basis || a?.content?.basis === 'partial' || b.content?.basis === 'partial' ||
      !hasCrowding(a?.crowding) || !hasCrowding(b.crowding)) {
    return { comparability: 'directional', review: [], reduced: false };
  }
  const x = a.crowding, y = b.crowding;
  const threshold = { contourDensity: (0.0494 - 0.0296) * deltaScale, contourCongestion: (0.7112 - 0.6033) * deltaScale,
    hotP90: (0.0494 - 0.0296) * deltaScale };
  const d = Object.fromEntries(Object.keys(threshold).map(k => [k, y[k] - x[k]]));
  const worse = Object.keys(d).filter(k => d[k] >= threshold[k]);
  const better = Object.keys(d).filter(k => d[k] <= -threshold[k]);
  const order = ['good', 'fair', 'bad'];
  const crossesWorse = ['contourDensityBand', 'contourCongestionBand'].some(k =>
    order.includes(x[k]) && order.includes(y[k]) && order.indexOf(x[k]) < order.indexOf(y[k]));
  const units = [a.content?.unitCoverage, b.content.unitCoverage], shares = [a.content?.contentShare, b.content.contentShare];
  const areaUp = have(...shares) && shares[1] - shares[0] >= 0.05;
  const textureUp = have(x.fineTexture, y.fineTexture) && y.fineTexture - x.fineTexture >= 2;
  const flatChange = y.uniformShare - x.uniformShare;
  const c0 = a.load?.contrastProxy, c1 = b.load.contrastProxy;
  const dimmed = c0 && c1 && have(c0.lRange, c1.lRange, c0.darkShare, c1.darkShare) &&
    c0.lRange > 0 && c1.lRange <= 0.75 * c0.lRange && c1.darkShare - c0.darkShare >= 0.03;
  const unchangedDom = a.content?.basis === 'measured' && b.content.basis === 'measured' &&
    within(...units, 0.005) && a.content.blockCount === b.content.blockCount;
  const review = [];
  const add = (check, detail, measured) => review.push({ check, detail, measured });
  if (worse.length >= 2 || crossesWorse) add('density-crowding-regression', 'Paired crowding readings worsened; inspect hotspots in context', d);
  if (unchangedDom && dimmed) add('density-contrast-suppression', 'Luma range fell and dark area grew without matching content change', { before: c0, after: c1 });
  if (unchangedDom && !dimmed && better.length && (areaUp || flatChange >= 0.10)) {
    add('density-padding-inflation', 'Crowding fell as the empty-area proxy or container area grew; measured units did not grow', {
      uniformDelta: flatChange, contentDelta: shares[1] - shares[0], unitDelta: units[1] - units[0],
    });
  }
  if (unchangedDom && ((textureUp && flatChange <= -0.05) || (worse.includes('contourDensity') && flatChange <= -0.10))) {
    add('density-noise-injection', 'Pixel texture or contours increased without matching changes to DOM units or blocks', { ...d, uniformDelta: flatChange, beforeTexture: x.fineTexture, afterTexture: y.fineTexture });
  }
  return { comparability: 'comparable', review, reduced: better.length > 0 && worse.length === 0 };
}

export function classifyDensity({ density, dom, pixels, row, state, extras, baseline, scrollStamp, scrollMismatch, pixelMs }) {
  const empty = { scopeSelector: state.scopeSelector, scannedElements: 0, shadowRootsScanned: 0, framesScanned: 0, uncoveredSurfaces: [], complete: false };
  const coverage = { ...(dom?.coverage ?? empty) };
  const domComplete = coverage.complete && !scrollMismatch;
  coverage.complete = Boolean(domComplete);
  const content = contentAxis(density, dom, !domComplete);
  const { contrastProxy = null, sourcePx, ...image } = pixels;
  const crowding = image.basis === 'measured' ? { ...image, hotspots: hotspotRegions(pixels, dom) } : image;
  const targetStats = extras?.targetStats ?? null, regions = extras?.regions ?? null;
  const typeHits = extras?.typeHits ?? null;
  const surfaceComplete = extras?.surfaceComplete ?? row.probes.surface?.coverage?.complete;
  const hierarchyComplete = extras?.['action-hierarchyComplete'] ?? row.probes['action-hierarchy']?.coverage?.complete;
  const loadComplete = domComplete && surfaceComplete && hierarchyComplete;
  const load = {
    basis: loadComplete ? 'measured' : dom || targetStats || regions ? 'partial' : 'notMeasured',
    tier1MaxPerRegion: regions ? Math.max(0, ...regions.map(r => r.tier1)) : null,
    tier1Basis: 'visible-primary-candidates', regions, independentChoices: dom?.choices ?? null,
    under24: targetStats?.under24 ?? null, under44: targetStats?.under44 ?? null, under48: targetStats?.under48 ?? null,
    targetsSampled: targetStats?.count ?? null, typeFloorHits: typeHits?.length ?? null, contrastProxy,
  };
  const basis = pixels.basis !== 'measured' && !dom ? 'notMeasured' :
    content.basis === 'notApplicable' && pixels.basis === 'measured' ? 'notApplicable' :
      pixels.basis === 'measured' && content.basis === 'measured' && load.basis === 'measured' ? 'measured' : 'partial';
  const algoVersion = pixelVersion(density.bezelContour);
  const evidence = { screenshotSha256: row.screenshot?.sha256 ?? null, sourcePx, normalizedLongEdge: LONG_EDGE,
    captureScale: 'css', measuredAtScroll: dom?.scroll ?? null, scrollMismatch, algoVersion, pixelMs };
  // Local source and slot names are compared, not machine-specific output paths.
  evidence.captureKey = density.product && scrollStamp && !scrollMismatch && pixels.basis === 'measured' ? digest([
    density.product, density.fixture, density.pageType, row.component, row.state, state.densityRoute,
    row.viewport.width, row.viewport.height, row.theme, row.geometry, evidence.captureScale, sourcePx, algoVersion, scrollStamp,
    content.basis, content.densityBasis, load.basis, state.scopeSelector, state.modalSelector, state.actions, state.assertions,
    density.regions, density.contentUnits, density.keyTasks, state.adoptedRules,
  ]) : null;
  const result = {
    basis, pageType: density.pageType, axes: { crowding, content, load }, coverage, evidence,
    keyTasks: dom?.keyTasks ?? null, limitations: dom?.limitations ?? [],
    comparability: baseline ? 'directional' : 'unpaired', review: [], violations: [], advisories: [],
  };
  const v = result.violations, a = result.advisories;
  const add = (items, check, ruleId, detail, other = {}) => items.push({ check, ruleId, detail, ...other,
    level: items === v ? 'required' : 'advisory' });
  const review = (check, detail, measured) => add(a, check, 'DEN-6', detail, { escalation: 'review', ...(measured ? { measured } : {}) });

  const candidates = evidence.captureKey ? baseline?.states?.map(r => r.probes?.density)
    .filter(p => p?.evidence?.captureKey === evidence.captureKey) ?? [] : [];
  const prior = candidates.length === 1 ? candidates[0] : null;
  const paired = prior ? compareDensity(prior, result, density.review) : null;
  if (paired) {
    result.comparability = paired.comparability;
    for (const item of paired.review) review(item.check, item.detail, item.measured);
  }
  if (baseline && result.comparability !== 'comparable') {
    const sameSlot = baseline.states?.filter(r => r.component === row.component && r.state === row.state &&
      r.viewport?.width === row.viewport.width && r.viewport?.height === row.viewport.height &&
      r.theme === row.theme && r.geometry === row.geometry) ?? [];
    const partial = (prior ?? (sameSlot.length === 1 ? sameSlot[0].probes?.density : null))?.axes?.content;
    if (partial?.basis === 'partial' || content.basis === 'partial') {
      const fromBaseline = partial?.basis === 'partial';
      const reason = (fromBaseline ? partial.reason : content.reason) ?? 'insufficient-content-evidence';
      result.baselineWarning = {
        code: fromBaseline ? 'baseline-content-partial' : 'current-content-partial',
        reason,
        detail: `No density delta: ${fromBaseline ? 'baseline' : 'current capture'} content.basis=partial (${reason}). Verify declared visible content regions and units, then recapture a matching baseline.`,
      };
    }
    add(a, 'density-directional', 'DEN-7', result.baselineWarning?.detail ?? 'No unique baseline with the same measured capture contract');
  }

  const ranges = RANGES[density.pageType];
  if (ranges) for (const [key, [min, max]] of Object.entries(ranges)) {
    const axis = key === 'tier1MaxPerRegion' ? load : content;
    const value = axis[key];
    if (axis.basis === 'measured' && Number.isFinite(value) && (value < min || value > max)) {
      add(a, 'density-working-range', 'DEN-3', key + ' outside the uncalibrated KFL working range', { measured: { value, min, max } });
    }
  }
  const declaredReduction = density.intent === 'reduce' || density.claim === 'improved';
  if (domComplete && (declaredReduction || paired?.reduced)) for (const task of dom.keyTasks) {
    const regressed = prior?.keyTasks?.some(t => t.name === task.name && t.hitOk === true);
    if (!task.hitOk && (declaredReduction || regressed)) {
      add(v, 'density-hidden-content', 'DEN-5a', 'Declared task is not visible and pointer-reachable in this state: ' + task.name, { element: task.selector });
    }
  }
  if (density.claim === 'pass' && basis !== 'measured') {
    add(v, 'density-unmeasured-claim', 'DEN-5b', 'The manifest claims a density pass without fully measured evidence (' + basis + ')');
  }
  if (density.claim === 'improved' && (basis !== 'measured' || !paired?.reduced || !dom?.keyTasks?.length || !(content.unitCoverage > 0))) {
    review('density-claim-unverified', 'Improvement needs reduced crowding in a comparable measured frame, visible content units, and declared task reachability');
  }
  if (domComplete && surfaceComplete) {
    const beforeLoad = prior?.axes?.load;
    const qualifies = (key, count) => count > 0 && (density.intent === 'reduce' ||
      (paired?.reduced && Number.isFinite(beforeLoad?.[key]) && count > beforeLoad[key]));
    if (qualifies('typeFloorHits', load.typeFloorHits)) for (const f of extras.adoptedTypeHits ?? []) {
      add(v, 'density-compacted-type', 'DEN-4a', 'Adopted type floor was violated: ' + f.detail, { element: f.element });
    }
    // 48 is an explicitly adopted target contract; 44 remains diagnostic.
    const size = state.adoptedRules.includes('DEN-4b-48') ? 48 : 24;
    const targetKey = 'under' + size;
    if (qualifies(targetKey, load[targetKey])) for (const element of targetStats.failures[targetKey]) {
      add(v, 'density-compacted-target', 'DEN-4b', 'Current target fails the ' + size + ' CSS px hit-area sample', { element });
    }
  }
  return result;
}
