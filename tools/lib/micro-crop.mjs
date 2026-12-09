// KFL Layer 3: Change-driven 3x micro-control close-up Contact Sheet generator (VER-1b).
// Captures each target control's boundingBox expanded by paddingPx (default 24 CSS px)
// at true scale× DPR (default 3× via CDP device metrics override, falling back to
// crisp nearest-neighbor scaling) and composites a labeled Contact Sheet PNG inside an
// isolated, JavaScript-disabled Playwright context (zero extra npm dependencies).

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Self-contained browser-side collector for micro-crop target geometry.
function collectCropTargets(opts) {
  const {
    scopeSelector = null,
    modalSelector = null,
    targetSelectors = null,
    flaggedElements = [],
    maxTargets = 24,
  } = opts ?? {};

  const viewOf = (el) => el?.ownerDocument?.defaultView || window;
  const csOf = (el) => viewOf(el).getComputedStyle(el);

  const parentAcrossShadow = (el) => {
    if (!el) return null;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode?.();
    if (root && root.host) return root.host;
    return null;
  };

  const closestAcrossShadow = (el, selector) => {
    for (let cur = el; cur; cur = parentAcrossShadow(cur)) {
      if (cur.nodeType === 1 && cur.matches?.(selector)) return cur;
    }
    return null;
  };

  const deepContains = (ancestor, node) => {
    if (!ancestor || !node) return false;
    if (ancestor === node) return true;
    for (let cur = node; cur; ) {
      if (cur === ancestor) return true;
      if (cur.parentNode) cur = cur.parentNode;
      else if (cur.host) cur = cur.host;
      else break;
    }
    return false;
  };

  const label = (e) => {
    if (!e || e.nodeType !== 1) return 'unknown';
    if (e.id) return '#' + e.id;
    const cls = typeof e.className === 'string' && e.className.trim()
      ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.')
      : '';
    return e.tagName.toLowerCase() + cls;
  };

  const visible = (e) => {
    if (!e || e.nodeType !== 1) return false;
    if (closestAcrossShadow(e, '[inert]')) return false;
    if (typeof e.checkVisibility === 'function') {
      if (!e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    } else {
      const cs = csOf(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    }
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const isVisuallyHidden = (el) => {
    for (let cur = el; cur && cur.nodeType === 1; cur = parentAcrossShadow(cur)) {
      const cs = csOf(cur);
      if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath === 'inset(50%)' || cs.clipPath === 'inset(100%)') {
        return true;
      }
      const r = cur.getBoundingClientRect();
      if (r.width <= 1.5 && r.height <= 1.5 && /^(hidden|clip)$/.test(cs.overflowX) && /^(hidden|clip)$/.test(cs.overflowY)) {
        return true;
      }
    }
    return false;
  };

  const isRotated = (cs) => {
    if (cs.rotate && cs.rotate !== 'none') {
      const m = cs.rotate.match(/(-?[\d.]+)\s*(deg|rad|grad|turn)\b/i);
      if (m && Math.abs(parseFloat(m[1]) % 360) > 0.5) return true;
    }
    if (cs.transform && cs.transform !== 'none') {
      const m2 = cs.transform.match(/^matrix\(([^)]+)\)$/);
      if (m2) {
        const nums = m2[1].split(',').map((s) => parseFloat(s.trim()));
        if (nums.length === 6) {
          const deg = Math.abs(((Math.atan2(nums[1], nums[0]) * 180) / Math.PI) % 360);
          if (deg > 0.5 && Math.abs(deg - 360) > 0.5) return true;
        }
      }
    }
    return false;
  };

  const scopeRoots = scopeSelector ? [...document.querySelectorAll(scopeSelector)] : [document.body];
  if (scopeSelector && !scopeRoots.length) {
    return { scopeMissing: true, targetsMissing: false, targets: [] };
  }

  // Collect elements in main document (+ open shadow roots); iframe targets are skipped from top-page viewport clip
  // unless they resolve in main document coordinates.
  const allScoped = [];
  const visited = new Set();
  const walk = (node) => {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (node.nodeType === 1) {
      allScoped.push(node);
      if (node.shadowRoot) {
        for (const c of node.shadowRoot.children) walk(c);
      }
      for (const c of node.children) walk(c);
    }
  };
  for (const r of scopeRoots) walk(r);

  const modalSel =
    modalSelector || ':modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-kfl-modal-root]';
  const modalCandidates = allScoped.filter((e) => e.matches?.(modalSel) && visible(e));
  modalCandidates.sort((a, b) => (parseInt(csOf(a).zIndex, 10) || 0) - (parseInt(csOf(b).zIndex, 10) || 0));
  const activeModal = modalCandidates.at(-1) ?? null;
  const activeElements = activeModal ? allScoped.filter((e) => deepContains(activeModal, e)) : allScoped;

  const flaggedMap = new Map();
  for (const f of flaggedElements) {
    const cleanEl = String(f.element || '').replace(/::(?:before|after)$/, '');
    if (!flaggedMap.has(cleanEl)) {
      flaggedMap.set(cleanEl, { status: f.status, ruleId: f.ruleId, summaries: [f.summary] });
    } else {
      const entry = flaggedMap.get(cleanEl);
      if (entry.status !== 'fail' && f.status === 'fail') entry.status = 'fail';
      if (!entry.ruleId && f.ruleId) entry.ruleId = f.ruleId;
      if (f.summary && !entry.summaries.includes(f.summary)) entry.summaries.push(f.summary);
    }
  }

  let selectedEls = [];
  if (Array.isArray(targetSelectors) && targetSelectors.length > 0) {
    const seen = new Set();
    for (const sel of targetSelectors) {
      for (const el of activeElements) {
        if (seen.has(el)) continue;
        try {
          if (el.matches?.(sel) && visible(el) && !isVisuallyHidden(el)) {
            seen.add(el);
            selectedEls.push(el);
          }
        } catch {
          return { scopeMissing: false, invalidSelector: sel, targets: [] };
        }
      }
    }
    if (!selectedEls.length) {
      return { scopeMissing: false, targetsMissing: true, targets: [] };
    }
  } else {
    // Auto-discover micro-controls and flagged elements in scope.
    const ARIA_MICRO = '[role="slider"], [role="switch"], [role="radio"], [role="checkbox"], [role="progressbar"]';
    const COMPACT_BTN = 'button, [role="button"]';
    const candidates = [];
    const seen = new Set();

    for (const el of activeElements) {
      if (seen.has(el) || !visible(el) || isVisuallyHidden(el)) continue;
      const elLabel = label(el);
      const r = el.getBoundingClientRect();
      const cs = csOf(el);
      const flagged = flaggedMap.get(elLabel);

      let priority = -1;
      if (flagged) {
        priority = flagged.status === 'fail' ? 0 : 1;
      } else if (el.matches?.(ARIA_MICRO)) {
        priority = 2;
      } else if (el.matches?.(COMPACT_BTN) && r.width <= 64 && r.height <= 64 && r.width >= 10 && r.height >= 10) {
        priority = 3;
      } else if (isRotated(cs) && r.width <= 120 && r.height <= 120 && r.width >= 6 && r.height >= 6) {
        priority = 4;
      }

      if (priority >= 0) {
        seen.add(el);
        candidates.push({ el, priority });
      }
    }

    // Deduplicate nested micro-elements: if an ARIA micro-control parent (e.g. [role=slider]) is
    // already selected, keep the parent (inheriting any child fail/warn status) so the full control
    // appears cleanly in a single close-up tile instead of duplicating track + thumb separately.
    const candSet = new Set(candidates.map((c) => c.el));
    const merged = [];
    for (const c of candidates) {
      const enclosingAria = closestAcrossShadow(parentAcrossShadow(c.el), ARIA_MICRO);
      if (enclosingAria && candSet.has(enclosingAria)) {
        // Propagate child's failure metadata onto parent if parent didn't have one.
        const childFlag = flaggedMap.get(label(c.el));
        const parentLabel = label(enclosingAria);
        if (childFlag) {
          if (!flaggedMap.has(parentLabel)) {
            flaggedMap.set(parentLabel, {
              status: childFlag.status,
              ruleId: childFlag.ruleId,
              summaries: [...childFlag.summaries],
            });
          } else {
            const pEntry = flaggedMap.get(parentLabel);
            if (pEntry.status !== 'fail' && childFlag.status === 'fail') pEntry.status = 'fail';
            for (const s of childFlag.summaries) {
              if (!pEntry.summaries.includes(s)) pEntry.summaries.push(s);
            }
          }
        }
        continue;
      }
      merged.push(c);
    }

    merged.sort((a, b) => a.priority - b.priority);
    selectedEls = merged.slice(0, maxTargets).map((c) => c.el);
  }

  // Build document-space bounding boxes + status metadata.
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const docW = Math.max(document.documentElement.scrollWidth, window.innerWidth);
  const docH = Math.max(document.documentElement.scrollHeight, window.innerHeight);

  const targets = selectedEls.map((el, idx) => {
    const r = el.getBoundingClientRect();
    const elLabel = label(el);
    // Match exact label or any descendant flagged label.
    let matched = flaggedMap.get(elLabel) ?? null;
    if (!matched) {
      const merged = { status: 'ok', ruleId: null, summaries: [] };
      const descLabels = new Set([elLabel]);
      for (const desc of el.querySelectorAll('*')) descLabels.add(label(desc));
      for (const f of flaggedElements) {
        const cleanEl = String(f.element || '').replace(/::(?:before|after)$/, '');
        if (!descLabels.has(cleanEl)) continue;
        if (merged.status !== 'fail') merged.status = f.status;
        if (!merged.ruleId && f.ruleId) merged.ruleId = f.ruleId;
        if (f.summary && !merged.summaries.includes(f.summary)) merged.summaries.push(f.summary);
      }
      if (merged.summaries.length) matched = merged;
    }
    return {
      index: idx + 1,
      element: elLabel,
      status: matched?.status ?? 'ok',
      ruleId: matched?.ruleId ?? null,
      summary: matched ? matched.summaries.join(' | ') : 'clean',
      docBox: {
        x: r.left + scrollX,
        y: r.top + scrollY,
        width: r.width,
        height: r.height,
      },
    };
  });

  return {
    scopeMissing: false,
    targetsMissing: false,
    invalidSelector: null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    docSize: { width: docW, height: docH },
    savedScroll: { x: scrollX, y: scrollY },
    targets,
  };
}

export async function captureMicroContactSheet(browser, page, opts = {}) {
  const {
    scopeSelector = null,
    modalSelector = null,
    targetSelectors = null,
    paddingPx = 24,
    scale = 3,
    microResult = null,
    sourceLabel = '',
    viewport = { width: 1280, height: 900 },
  } = opts;

  // Build compact status list from micro-geometry probe results so tiles show accurate FAIL/WARN/OK badges.
  const flaggedElements = [];
  for (const v of microResult?.violations ?? []) {
    flaggedElements.push({
      element: v.element,
      status: 'fail',
      ruleId: v.ruleId ?? 'ALN-21',
      summary: `${v.check}: ${v.detail}`,
    });
  }
  for (const a of microResult?.advisories ?? []) {
    flaggedElements.push({
      element: a.element,
      status: 'warn',
      ruleId: a.ruleId ?? 'ALN-21',
      summary: `${a.check}: ${a.detail}`,
    });
  }

  const collected = await page.evaluate(collectCropTargets, {
    scopeSelector,
    modalSelector,
    targetSelectors,
    flaggedElements,
    maxTargets: targetSelectors?.length ? 48 : 24,
  });

  if (collected.scopeMissing) {
    throw new Error(`scopeSelector "${scopeSelector}" matched 0 elements`);
  }
  if (collected.invalidSelector) {
    throw new Error(`Invalid microTargets selector "${collected.invalidSelector}"`);
  }
  if (collected.targetsMissing) {
    throw new Error(`microTargets "${targetSelectors.join(', ')}" matched 0 visible elements`);
  }

  const vpW = collected.viewport.width || viewport.width;
  const vpH = collected.viewport.height || viewport.height;
  const docW = collected.docSize.width;
  const docH = collected.docSize.height;

  // Try CDP deviceScaleFactor = scale for razor-sharp native vector 3× crops while preserving live state.
  let cdp = null;
  let nativeHiDpi = false;
  try {
    cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: vpW,
      height: vpH,
      deviceScaleFactor: scale,
      mobile: false,
    });
    // Allow one animation frame for Chromium compositor to rasterize at scale× DPR.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    nativeHiDpi = true;
  } catch {
    nativeHiDpi = false;
  }

  const tiles = [];
  try {
    for (const t of collected.targets) {
      const rawLeft = Math.max(0, Math.floor(t.docBox.x - paddingPx));
      const rawTop = Math.max(0, Math.floor(t.docBox.y - paddingPx));
      const rawRight = Math.min(docW, Math.ceil(t.docBox.x + t.docBox.width + paddingPx));
      const rawBottom = Math.min(docH, Math.ceil(t.docBox.y + t.docBox.height + paddingPx));
      const cropW = Math.max(1, Math.min(rawRight - rawLeft, vpW));
      const cropH = Math.max(1, Math.min(rawBottom - rawTop, vpH));

      // Scroll page so the entire padded crop rect sits comfortably inside the viewport.
      const targetScrollX = Math.max(0, Math.min(rawLeft, Math.max(0, docW - vpW)));
      const targetScrollY = Math.max(0, Math.min(rawTop, Math.max(0, docH - vpH)));
      await page.evaluate(
        ({ sx, sy }) => window.scrollTo({ left: sx, top: sy, behavior: 'instant' }),
        { sx: targetScrollX, sy: targetScrollY },
      );
      const actualScroll = await page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }));

      const clipX = Math.max(0, Math.min(vpW - 1, rawLeft - actualScroll.x));
      const clipY = Math.max(0, Math.min(vpH - 1, rawTop - actualScroll.y));
      const clipW = Math.max(1, Math.min(cropW, vpW - clipX));
      const clipH = Math.max(1, Math.min(cropH, vpH - clipY));

      const cropBuf = await page.screenshot({
        type: 'png',
        clip: { x: clipX, y: clipY, width: clipW, height: clipH },
        animations: 'disabled',
      });

      tiles.push({
        index: t.index,
        element: t.element,
        status: t.status,
        ruleId: t.ruleId,
        summary: t.summary,
        box: {
          x: Math.round(t.docBox.x * 100) / 100,
          y: Math.round(t.docBox.y * 100) / 100,
          width: Math.round(t.docBox.width * 100) / 100,
          height: Math.round(t.docBox.height * 100) / 100,
        },
        cropBox: { x: rawLeft, y: rawTop, width: clipW, height: clipH },
        displayWidthPx: Math.round(clipW * scale),
        displayHeightPx: Math.round(clipH * scale),
        dataUrl: `data:image/png;base64,${cropBuf.toString('base64')}`,
      });
    }
  } finally {
    // Always restore original scroll position and DPR cleanly.
    await page
      .evaluate(
        ({ sx, sy }) => window.scrollTo({ left: sx, top: sy, behavior: 'instant' }),
        { sx: collected.savedScroll.x, sy: collected.savedScroll.y },
      )
      .catch(() => {});
    if (cdp) {
      if (nativeHiDpi) {
        await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      }
      await cdp.detach().catch(() => {});
    }
  }

  // Composite the labeled Contact Sheet PNG inside an isolated, JS-disabled browser context.
  const failCount = tiles.filter((t) => t.status === 'fail').length;
  const warnCount = tiles.filter((t) => t.status === 'warn').length;
  const okCount = tiles.filter((t) => t.status === 'ok').length;

  const widestImg = tiles.reduce((m, t) => Math.max(m, t.displayWidthPx), 240);
  const sheetWidth = Math.max(1120, Math.min(1840, widestImg + 96));

  const tileHtml = tiles.length
    ? tiles
        .map((t) => {
          const badgeClass = t.status === 'fail' ? 'badge-fail' : t.status === 'warn' ? 'badge-warn' : 'badge-ok';
          const badgeText = t.status === 'fail' ? 'FAIL' : t.status === 'warn' ? 'WARN' : 'OK';
          const imgW = Math.min(t.displayWidthPx, sheetWidth - 96);
          const imgH = Math.round((imgW / Math.max(1, t.displayWidthPx)) * t.displayHeightPx);
          const tileW = Math.min(sheetWidth - 48, Math.max(336, imgW + 46));
          const idxStr = String(t.index).padStart(2, '0');
          return `<article class="tile tile-${t.status}" style="width:${tileW}px">
            <header class="tile-head">
              <span class="tile-idx">#${idxStr}</span>
              <code class="tile-sel">${escapeHtml(t.element)}</code>
              <span class="badge ${badgeClass}">${badgeText}${t.ruleId ? ` · ${escapeHtml(t.ruleId)}` : ''}</span>
            </header>
            <div class="stage">
              <img class="crop-img ${nativeHiDpi ? 'hidpi' : 'pixelated'}" src="${t.dataUrl}" width="${imgW}" height="${imgH}" alt="${escapeHtml(t.element)}" />
            </div>
            <footer class="tile-foot">
              <span class="dims">box ${Math.round(t.box.width)}×${Math.round(t.box.height)} CSS px · crop ${t.cropBox.width}×${t.cropBox.height} @${scale}× (${t.displayWidthPx}×${t.displayHeightPx} px)</span>
              <span class="summary">${escapeHtml(t.summary)}</span>
            </footer>
          </article>`;
        })
        .join('\n')
    : `<div class="empty">No matching micro-controls found in scope.</div>`;

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    background: #14161a;
    color: #e6e9ef;
    font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  }
  .sheet-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 14px;
    margin-bottom: 20px;
    border-bottom: 1px solid #2b303b;
  }
  .sheet-title {
    font-size: 16px;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: #f4f6fa;
  }
  .sheet-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    font-size: 12px;
    color: #a3abb8;
  }
  .sheet-meta strong { color: #e6e9ef; }
  .pill-fail { color: #ff7b7b; font-weight: 600; }
  .pill-warn { color: #f6c453; font-weight: 600; }
  .pill-ok { color: #6ee7b7; font-weight: 600; }
  .grid {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 18px;
  }
  .tile {
    background: #1c2026;
    border: 1px solid #2e3440;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex: 0 0 auto;
    max-width: 100%;
  }
  .tile-fail { border-color: #7f2d2d; }
  .tile-warn { border-color: #785a1c; }
  .tile-head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tile-idx {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 11px;
    color: #8b95a5;
  }
  .tile-sel {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    color: #f0f3f8;
    background: #252b34;
    padding: 2px 6px;
  }
  .badge {
    margin-left: auto;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
  }
  .badge-fail { background: #3f1818; color: #ff8a8a; border: 1px solid #8a3030; }
  .badge-warn { background: #3b2d12; color: #f8cf6a; border: 1px solid #8c681c; }
  .badge-ok { background: #143326; color: #7aeab9; border: 1px solid #26694d; }
  .stage {
    padding: 10px;
    background-color: #232830;
    background-image:
      linear-gradient(45deg, #2a303a 25%, transparent 25%),
      linear-gradient(-45deg, #2a303a 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #2a303a 75%),
      linear-gradient(-45deg, transparent 75%, #2a303a 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 1px solid #323946;
  }
  .crop-img {
    display: block;
    border: 1px solid #4c566a;
  }
  .crop-img.pixelated {
    image-rendering: pixelated;
  }
  .tile-foot {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    max-width: 100%;
  }
  .dims {
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    color: #9ba5b5;
  }
  .summary {
    color: #d5dce6;
    word-break: break-word;
    max-width: 640px;
  }
  .empty {
    padding: 32px;
    color: #9ba5b5;
    border: 1px dashed #3a4150;
    width: 100%;
    text-align: center;
  }
</style>
</head>
<body>
  <header class="sheet-head">
    <div class="sheet-title">KFL ${scale}× Micro-Control Contact Sheet</div>
    <div class="sheet-meta">
      ${sourceLabel ? `<span>source: <strong>${escapeHtml(sourceLabel)}</strong></span>` : ''}
      <span>viewport: <strong>${vpW}×${vpH}</strong></span>
      <span>pad: <strong>+${paddingPx}px</strong></span>
      <span>render: <strong>${nativeHiDpi ? `${scale}× native DPR` : `${scale}× pixel zoom`}</strong></span>
      <span>targets: <strong>${tiles.length}</strong> (<span class="pill-fail">${failCount} FAIL</span> · <span class="pill-warn">${warnCount} WARN</span> · <span class="pill-ok">${okCount} OK</span>)</span>
    </div>
  </header>
  <main class="grid">
    ${tileHtml}
  </main>
</body>
</html>`;

  const sheetCtx = await browser.newContext({
    viewport: { width: sheetWidth, height: 800 },
    deviceScaleFactor: 1,
    javaScriptEnabled: false,
  });
  try {
    const sheetPage = await sheetCtx.newPage();
    await sheetPage.setContent(html, { waitUntil: 'load' });
    const bytes = await sheetPage.screenshot({ type: 'png', fullPage: true });
    return {
      bytes,
      scale,
      paddingPx,
      nativeHiDpi,
      targetCount: tiles.length,
      targets: tiles.map(({ dataUrl: _omit, displayWidthPx: _w, displayHeightPx: _h, ruleId: _r, ...rest }) => rest),
    };
  } finally {
    await sheetCtx.close().catch(() => {});
  }
}
