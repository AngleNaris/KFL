// KFL micro-geometry probe (ALN-21):
// Layer 1 (required):
//   - micro-aria-alignment: concentric/axial centering for ARIA composite micro-controls
//     (slider, switch, radio, checkbox, progressbar), with <= 1.5px optical tolerance (>= 2.0px fail).
//   - micro-icon-button-centering: single-SVG or single-symbol compact buttons severely off-center
//     or protruding past their inner border box.
//   - micro-overflow-clipping: compact interactive elements, rotated micro-elements, child indicators,
//     or compact ::before/::after accents clipped by >= 1.0px by an overflow: hidden|clip ancestor.
// Layer 2 (advisory, non-blocking unless explicitly adopted via adoptedRules):
//   - css-rotate-transform-conflict: individual CSS `rotate` combined with `transform` translation
//     (CSS Transforms Level 2 rotated-axis shift trap).
//   - css-padding-box-hijack: compact control whose padding starves its content box or severely
//     skews inner icon/symbol alignment.
//
// Functions passed to page.evaluate are self-contained because Playwright serializes them.

export function inspectMicroGeometry(arg) {
  const opts = arg ?? {};
  const scopeSelector = opts.scopeSelector ?? null;
  const modalSelector = opts.modalSelector ?? null;
  const alignFailPx = Number.isFinite(opts.alignFailPx) ? opts.alignFailPx : 2.0;
  const clipFailPx = Number.isFinite(opts.clipFailPx) ? opts.clipFailPx : 1.0;

  const coverage = {
    scopeSelector,
    scannedElements: 0,
    shadowRootsScanned: 0,
    framesScanned: 0,
    uncoveredSurfaces: [],
    complete: false,
  };
  const uncoveredKeys = new Set();
  const addUncovered = (kind, element, detail) => {
    const key = `${kind}|${element}`;
    if (uncoveredKeys.has(key)) return;
    uncoveredKeys.add(key);
    coverage.uncoveredSurfaces.push({ kind, element, detail });
  };

  const viewOf = (el) => el?.ownerDocument?.defaultView || window;
  const csOf = (el, pseudo) => viewOf(el).getComputedStyle(el, pseudo);
  const px = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const round2 = (n) => Math.round(n * 100) / 100;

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

  const isVisibleColor = (raw) => {
    if (!raw) return false;
    const c = raw.trim().toLowerCase();
    if (c === 'transparent' || c === 'none') return false;
    const rgba = c.match(/^rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*([\d.]+)\s*\)$/);
    if (rgba) return parseFloat(rgba[1]) > 0.001;
    const slash = c.match(/\/\s*([\d.]+)(%?)\s*\)$/);
    if (slash) {
      const val = parseFloat(slash[1]);
      return (slash[2] === '%' ? val / 100 : val) > 0.001;
    }
    return true;
  };

  const hasVisualPaint = (cs) => {
    if (isVisibleColor(cs.backgroundColor)) return true;
    if (cs.backgroundImage && cs.backgroundImage !== 'none') return true;
    if (
      (px(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && isVisibleColor(cs.borderTopColor)) ||
      (px(cs.borderRightWidth) > 0 && cs.borderRightStyle !== 'none' && isVisibleColor(cs.borderRightColor)) ||
      (px(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none' && isVisibleColor(cs.borderBottomColor)) ||
      (px(cs.borderLeftWidth) > 0 && cs.borderLeftStyle !== 'none' && isVisibleColor(cs.borderLeftColor))
    ) {
      return true;
    }
    if (cs.boxShadow && cs.boxShadow !== 'none') return true;
    return false;
  };

  // Parse computed transform matrix translation and rotation angle.
  const parseTransformMatrix = (raw) => {
    if (!raw || raw === 'none') return { hasMatrix: false, tx: 0, ty: 0, angleDeg: 0 };
    const m2 = raw.match(/^matrix\(([^)]+)\)$/);
    if (m2) {
      const nums = m2[1].split(',').map((s) => parseFloat(s.trim()));
      if (nums.length === 6 && nums.every(Number.isFinite)) {
        const [a, b, , , tx, ty] = nums;
        const angleDeg = (Math.atan2(b, a) * 180) / Math.PI;
        return { hasMatrix: true, tx, ty, angleDeg };
      }
    }
    const m3 = raw.match(/^matrix3d\(([^)]+)\)$/);
    if (m3) {
      const nums = m3[1].split(',').map((s) => parseFloat(s.trim()));
      if (nums.length === 16 && nums.every(Number.isFinite)) {
        const angleDeg = (Math.atan2(nums[1], nums[0]) * 180) / Math.PI;
        return { hasMatrix: true, tx: nums[12], ty: nums[13], angleDeg };
      }
    }
    return { hasMatrix: false, tx: 0, ty: 0, angleDeg: 0 };
  };

  const parseIndividualRotateDeg = (raw) => {
    if (!raw || raw === 'none') return 0;
    const m = raw.match(/(-?[\d.]+)\s*(deg|rad|grad|turn)\b/i);
    if (!m) return 0;
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val)) return 0;
    const unit = m[2].toLowerCase();
    if (unit === 'deg') return val;
    if (unit === 'rad') return (val * 180) / Math.PI;
    if (unit === 'grad') return val * 0.9;
    if (unit === 'turn') return val * 360;
    return 0;
  };

  const isEffectivelyRotated = (cs) => {
    const indDeg = parseIndividualRotateDeg(cs.rotate);
    if (Math.abs(indDeg % 360) > 0.5 && Math.abs(Math.abs(indDeg % 360) - 360) > 0.5) return true;
    const tm = parseTransformMatrix(cs.transform);
    const mod = Math.abs(tm.angleDeg % 360);
    return mod > 0.5 && Math.abs(mod - 360) > 0.5;
  };

  // Compute deterministic viewport AABB for an absolute-positioned ::before / ::after pseudo-element.
  const measureAbsolutePseudoBox = (el, pseudo) => {
    const ps = csOf(el, pseudo);
    if (ps.content === 'none' || ps.content === 'normal' || ps.display === 'none' || parseFloat(ps.opacity) === 0) {
      return null;
    }
    if (!hasVisualPaint(ps)) return null;
    if (ps.position !== 'absolute') return null;
    const rawW = parseFloat(ps.width);
    const rawH = parseFloat(ps.height);
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) return null;

    const w =
      ps.boxSizing === 'border-box'
        ? rawW
        : rawW + px(ps.paddingLeft) + px(ps.paddingRight) + px(ps.borderLeftWidth) + px(ps.borderRightWidth);
    const h =
      ps.boxSizing === 'border-box'
        ? rawH
        : rawH + px(ps.paddingTop) + px(ps.paddingBottom) + px(ps.borderTopWidth) + px(ps.borderBottomWidth);
    if (w <= 0 || h <= 0) return null;

    // Resolve containing block (nearest positioned ancestor, usually el itself).
    let cb = el;
    if (csOf(el).position === 'static') {
      cb = el.offsetParent || el.ownerDocument?.body;
    }
    if (!cb) return null;
    if (isEffectivelyRotated(csOf(cb))) return null;
    const cbRect = cb.getBoundingClientRect();
    const cbPadLeft = cbRect.left + cb.clientLeft;
    const cbPadTop = cbRect.top + cb.clientTop;
    const cbPadW = cb.clientWidth;
    const cbPadH = cb.clientHeight;

    const hasLeft = ps.left !== 'auto';
    const hasRight = ps.right !== 'auto';
    const hasTop = ps.top !== 'auto';
    const hasBottom = ps.bottom !== 'auto';
    if (!hasLeft && !hasRight && !hasTop && !hasBottom) return null;

    const mL = px(ps.marginLeft);
    const mR = px(ps.marginRight);
    const mT = px(ps.marginTop);
    const mB = px(ps.marginBottom);

    let x0 = cbPadLeft;
    if (hasLeft) x0 = cbPadLeft + px(ps.left) + mL;
    else if (hasRight) x0 = cbPadLeft + cbPadW - px(ps.right) - mR - w;

    let y0 = cbPadTop;
    if (hasTop) y0 = cbPadTop + px(ps.top) + mT;
    else if (hasBottom) y0 = cbPadTop + cbPadH - px(ps.bottom) - mB - h;

    // Build CSS Transforms Level 2 matrix around transform-origin: translate -> rotate -> scale -> transform.
    const originParts = (ps.transformOrigin || `${w / 2}px ${h / 2}px`).trim().split(/\s+/);
    const ox = Number.isFinite(parseFloat(originParts[0])) ? parseFloat(originParts[0]) : w / 2;
    const oy = Number.isFinite(parseFloat(originParts[1])) ? parseFloat(originParts[1]) : h / 2;

    const win = viewOf(el);
    const Mat = win.DOMMatrix || DOMMatrix;
    let m = new Mat();
    m = m.translate(x0 + ox, y0 + oy);
    if (ps.translate && ps.translate !== 'none') {
      const parts = ps.translate.trim().split(/\s+/).map(px);
      m = m.translate(parts[0] || 0, parts[1] || 0);
    }
    const indDeg = parseIndividualRotateDeg(ps.rotate);
    if (indDeg !== 0) {
      m = m.rotate(indDeg);
    }
    if (ps.scale && ps.scale !== 'none') {
      const parts = ps.scale.trim().split(/\s+/).map(parseFloat).filter(Number.isFinite);
      if (parts.length) m = m.scale(parts[0], parts[1] ?? parts[0]);
    }
    if (ps.transform && ps.transform !== 'none') {
      try {
        m = m.multiply(new Mat(ps.transform));
      } catch {
        // Ignore unparseable transform
      }
    }
    m = m.translate(-ox, -oy);

    const corners = [
      m.transformPoint({ x: 0, y: 0 }),
      m.transformPoint({ x: w, y: 0 }),
      m.transformPoint({ x: w, y: h }),
      m.transformPoint({ x: 0, y: h }),
    ];
    const left = Math.min(...corners.map((c) => c.x));
    const right = Math.max(...corners.map((c) => c.x));
    const top = Math.min(...corners.map((c) => c.y));
    const bottom = Math.max(...corners.map((c) => c.y));
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
      rotated: isEffectivelyRotated(ps),
      cs: ps,
    };
  };

  // Detect native host bridges if present.
  const bridges = [];
  if (window.chrome?.webview) bridges.push('WebView2');
  if (window.__TAURI__ || window.__TAURI_INTERNALS__) bridges.push('Tauri');
  if (window.electronAPI || window.ipcRenderer || window.process?.versions?.electron) bridges.push('Electron');
  if (window.webkit?.messageHandlers) bridges.push('WKWebView');
  if (bridges.length) {
    addUncovered(
      'native-host-bridge',
      'window',
      `Native host bridge detected (${bridges.join(', ')}); OS chrome and native dialogs are outside DOM probe coverage`,
    );
  }

  const scopeRoots = scopeSelector ? [...document.querySelectorAll(scopeSelector)] : [document.body];
  if (scopeSelector && !scopeRoots.length) {
    return { scopeMissing: true, violations: [], advisories: [], coverage };
  }

  // Collect all elements in scope across open shadow roots and same-origin iframes.
  const allScoped = [];
  const visitedNodes = new Set();
  const visitedShadow = new Set();
  const visitedDocs = new Set();

  const walk = (node) => {
    if (!node || visitedNodes.has(node)) return;
    visitedNodes.add(node);
    if (node.nodeType === 1) {
      allScoped.push(node);
      coverage.scannedElements++;
      const win = viewOf(node);
      if (win?.__kflClosedShadowHosts__?.has(node)) {
        addUncovered('closed-shadow-root', label(node), 'Closed shadow root cannot be traversed by DOM probes');
      }
      if (node.localName === 'canvas' && visible(node)) {
        const r = node.getBoundingClientRect();
        addUncovered(
          'canvas',
          label(node),
          `Canvas surface (${Math.round(r.width)}x${Math.round(r.height)}) interior cannot be audited by DOM probes`,
        );
      }
      if ((node.localName === 'webview' || node.localName === 'embed' || node.localName === 'object') && visible(node)) {
        addUncovered(
          node.localName === 'webview' ? 'native-host-bridge' : 'embedded-object',
          label(node),
          `<${node.localName}> surface cannot be audited by DOM probes`,
        );
      }
      if (node.shadowRoot && !visitedShadow.has(node.shadowRoot)) {
        visitedShadow.add(node.shadowRoot);
        coverage.shadowRootsScanned++;
        for (const child of node.shadowRoot.children) walk(child);
      }
      if (node.localName === 'iframe' && visible(node)) {
        let frameDoc = null;
        try {
          frameDoc = node.contentDocument;
        } catch {
          frameDoc = null;
        }
        if (frameDoc && frameDoc.body && !visitedDocs.has(frameDoc)) {
          visitedDocs.add(frameDoc);
          coverage.framesScanned++;
          walk(frameDoc.body);
        } else if (!frameDoc) {
          addUncovered('cross-origin-iframe', label(node), 'Cross-origin or sandboxed iframe cannot be audited by DOM probes');
        }
      }
      for (const child of node.children) walk(child);
    } else if (node.children) {
      for (const child of node.children) walk(child);
    }
  };
  for (const r of scopeRoots) walk(r);

  // Scope to topmost visible active modal if present.
  const modalSel =
    modalSelector || ':modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-kfl-modal-root]';
  const modalCandidates = allScoped.filter((e) => e.matches?.(modalSel) && visible(e));
  modalCandidates.sort((a, b) => (parseInt(csOf(a).zIndex, 10) || 0) - (parseInt(csOf(b).zIndex, 10) || 0));
  const activeModal = modalCandidates.at(-1) ?? null;
  const activeElements = activeModal ? allScoped.filter((e) => deepContains(activeModal, e)) : allScoped;

  const violations = [];
  const advisories = [];
  const seenKey = new Set();

  const pushFinding = (bucket, check, ruleId, level, el, detail, measured) => {
    const elName = typeof el === 'string' ? el : label(el);
    const key = `${bucket}|${check}|${elName}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    const entry = {
      check,
      ruleId,
      level,
      element: elName,
      detail,
      ...(measured ? { measured } : {}),
    };
    if (bucket === 'violation') violations.push(entry);
    else advisories.push(entry);
  };

  // Helper: collect visible non-sr-only text nodes under an element.
  const visibleTextNodes = (root) => {
    const out = [];
    const visit = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.textContent && node.textContent.trim().length > 0) {
          const p = node.parentElement;
          if (p && visible(p) && !isVisuallyHidden(p)) out.push(node);
        }
        return;
      }
      if (node.nodeType !== 1) return;
      if (node !== root && (!visible(node) || isVisuallyHidden(node))) return;
      if (node.localName === 'svg') return; // Ignore <svg><title> text
      for (const child of node.childNodes) visit(child);
    };
    visit(root);
    return out;
  };

  // Helper: visible element descendants (not sr-only, not inside svg).
  const visibleDescendants = (root) => {
    const out = [];
    const visit = (el) => {
      for (const child of el.children) {
        if (!visible(child) || isVisuallyHidden(child)) continue;
        out.push(child);
        if (child.localName !== 'svg') visit(child);
      }
    };
    visit(root);
    return out;
  };

  const hasVisibleText = (el) => visibleTextNodes(el).length > 0;
  const rectCenter = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });

  const innerBorderBox = (el) => {
    const r = el.getBoundingClientRect();
    const cs = csOf(el);
    const bL = px(cs.borderLeftWidth);
    const bR = px(cs.borderRightWidth);
    const bT = px(cs.borderTopWidth);
    const bB = px(cs.borderBottomWidth);
    const left = r.left + bL;
    const right = Math.max(left, r.right - bR);
    const top = r.top + bT;
    const bottom = Math.max(top, r.bottom - bB);
    return { left, right, top, bottom, width: right - left, height: bottom - top };
  };

  const isCompactSquareish = (r, maxDim = 48) => {
    if (r.width < 3 || r.height < 3 || r.width > maxDim || r.height > maxDim) return false;
    const ratio = Math.max(r.width, r.height) / Math.min(r.width, r.height);
    return ratio <= 2.4;
  };

  // =========================================================================
  // LAYER 1 · CHECK 1: ARIA composite micro-control concentric/axial alignment
  // =========================================================================
  const ARIA_MICRO_SEL = '[role="slider"], [role="switch"], [role="radio"], [role="checkbox"], [role="progressbar"]';

  for (const el of activeElements) {
    if (!el.matches?.(ARIA_MICRO_SEL)) continue;
    if (!visible(el) || isVisuallyHidden(el)) continue;

    const role = el.getAttribute('role');
    const elRect = el.getBoundingClientRect();
    const desc = visibleDescendants(el);

    if (role === 'slider') {
      const orientationAttr = el.getAttribute('aria-orientation');
      const isThumbOnly =
        isCompactSquareish(elRect, 48) &&
        desc.filter((d) => !hasVisibleText(d) && d.localName !== 'svg').length === 0;

      if (isThumbOnly) {
        // WAI-ARIA APG / Radix pattern: [role="slider"] IS the thumb; locate sibling or parent track.
        const parent = parentAcrossShadow(el);
        if (!parent || !visible(parent)) continue;
        const pRect = parent.getBoundingClientRect();
        const vertical = orientationAttr === 'vertical' || (orientationAttr !== 'horizontal' && pRect.height > pRect.width * 2);

        // Prefer a dedicated thin track sibling inside parent; otherwise use parent's own box.
        const siblings = [...parent.children].filter((c) => c !== el && visible(c) && !isVisuallyHidden(c) && !hasVisibleText(c));
        let trackRect = null;
        for (const s of siblings) {
          const sr = s.getBoundingClientRect();
          if (vertical) {
            if (sr.height >= Math.max(32, pRect.height * 0.55) && sr.width <= Math.max(20, pRect.width)) {
              trackRect = sr;
              break;
            }
          } else {
            if (sr.width >= Math.max(32, pRect.width * 0.55) && sr.height <= Math.max(20, pRect.height)) {
              trackRect = sr;
              break;
            }
          }
        }
        if (!trackRect) {
          const elongated = vertical ? pRect.height >= 36 && pRect.height > pRect.width * 1.8 : pRect.width >= 36 && pRect.width > pRect.height * 1.8;
          if (elongated) trackRect = pRect;
        }
        if (!trackRect) continue;

        const tc = rectCenter(trackRect);
        const hc = rectCenter(elRect);
        const crossDelta = vertical ? Math.abs(hc.x - tc.x) : Math.abs(hc.y - tc.y);
        if (crossDelta >= alignFailPx) {
          pushFinding(
            'violation',
            'micro-aria-alignment',
            'ALN-21',
            'required',
            el,
            `Slider thumb center is ${round2(crossDelta)}px off the track ${vertical ? 'vertical' : 'horizontal'} centerline (threshold >= ${alignFailPx}px)`,
            {
              role: 'slider',
              axis: vertical ? 'x' : 'y',
              offsetPx: round2(crossDelta),
              thumbCenter: { x: round2(hc.x), y: round2(hc.y) },
              trackCenter: { x: round2(tc.x), y: round2(tc.y) },
            },
          );
        }
      } else {
        // Container pattern: [role="slider"] wraps track and thumb.
        const vertical = orientationAttr === 'vertical' || (orientationAttr !== 'horizontal' && elRect.height > elRect.width * 2);
        const primaryLen = vertical ? elRect.height : elRect.width;
        if (primaryLen < 32) continue;

        let trackEl = null;
        let trackRect = null;
        const thumbCandidates = [];

        for (const d of desc) {
          if (hasVisibleText(d)) continue;
          const dr = d.getBoundingClientRect();
          const dPrimary = vertical ? dr.height : dr.width;
          const dCross = vertical ? dr.width : dr.height;
          if (!trackEl && dPrimary >= primaryLen * 0.6 && dCross <= Math.max(16, (vertical ? elRect.width : elRect.height))) {
            trackEl = d;
            trackRect = dr;
            continue;
          }
          if (isCompactSquareish(dr, 48) && dPrimary < primaryLen * 0.45 && hasVisualPaint(csOf(d))) {
            thumbCandidates.push({ el: d, rect: dr });
          }
        }
        if (!trackRect) trackRect = elRect;

        // If no DOM thumb child, check absolute ::before/::after thumb.
        let thumbBox = null;
        let thumbTarget = el;
        if (thumbCandidates.length === 1) {
          thumbBox = thumbCandidates[0].rect;
          thumbTarget = thumbCandidates[0].el;
        } else if (thumbCandidates.length > 1) {
          // Pick the leaf-most painted compact thumb (e.g. skip wrapper that contains another thumb).
          const leaves = thumbCandidates.filter(
            (c) => !thumbCandidates.some((other) => other !== c && deepContains(c.el, other.el)),
          );
          if (leaves.length >= 1) {
            thumbBox = leaves[0].rect;
            thumbTarget = leaves[0].el;
          }
        } else {
          for (const pseudo of ['::after', '::before']) {
            const pb = measureAbsolutePseudoBox(el, pseudo);
            if (pb && isCompactSquareish(pb, 48)) {
              thumbBox = pb;
              thumbTarget = label(el) + pseudo;
              break;
            }
          }
        }
        if (!thumbBox) continue;

        const tc = rectCenter(trackRect);
        const hc = rectCenter(thumbBox);
        const crossDelta = vertical ? Math.abs(hc.x - tc.x) : Math.abs(hc.y - tc.y);
        if (crossDelta >= alignFailPx) {
          pushFinding(
            'violation',
            'micro-aria-alignment',
            'ALN-21',
            'required',
            thumbTarget,
            `Slider thumb center is ${round2(crossDelta)}px off the track ${vertical ? 'vertical' : 'horizontal'} centerline (threshold >= ${alignFailPx}px)`,
            {
              role: 'slider',
              axis: vertical ? 'x' : 'y',
              offsetPx: round2(crossDelta),
              thumbCenter: { x: round2(hc.x), y: round2(hc.y) },
              trackCenter: { x: round2(tc.x), y: round2(tc.y) },
            },
          );
        }
      }
      continue;
    }

    if (role === 'switch') {
      let trackEl = el;
      let trackRect = elRect;
      // If switch contains label text alongside a visual pill/track child, resolve the track child.
      if (hasVisibleText(el)) {
        const trackCand = desc.find((d) => {
          if (hasVisibleText(d)) return false;
          const dr = d.getBoundingClientRect();
          return dr.width >= 20 && dr.width <= 84 && dr.height >= 10 && dr.height <= 44 && dr.width > dr.height * 1.15 && hasVisualPaint(csOf(d));
        });
        if (!trackCand) continue;
        trackEl = trackCand;
        trackRect = trackCand.getBoundingClientRect();
      }
      if (trackRect.width > 96 || trackRect.height > 56) continue;

      const innerDesc = visibleDescendants(trackEl).filter((d) => !hasVisibleText(d));
      const leafThumbs = innerDesc.filter(
        (d) =>
          isCompactSquareish(d.getBoundingClientRect(), 44) &&
          hasVisualPaint(csOf(d)) &&
          !innerDesc.some((other) => other !== d && deepContains(d, other)),
      );

      let thumbBox = null;
      let thumbTarget = trackEl;
      if (leafThumbs.length === 1) {
        thumbBox = leafThumbs[0].getBoundingClientRect();
        thumbTarget = leafThumbs[0];
      } else if (leafThumbs.length === 0) {
        for (const pseudo of ['::after', '::before']) {
          const pb = measureAbsolutePseudoBox(trackEl, pseudo);
          if (pb && isCompactSquareish(pb, 44)) {
            thumbBox = pb;
            thumbTarget = label(trackEl) + pseudo;
            break;
          }
        }
      }
      if (!thumbBox) continue;

      const tc = rectCenter(trackRect);
      const hc = rectCenter(thumbBox);
      const dy = Math.abs(hc.y - tc.y);
      if (dy >= alignFailPx) {
        pushFinding(
          'violation',
          'micro-aria-alignment',
          'ALN-21',
          'required',
          thumbTarget,
          `Switch thumb center is ${round2(dy)}px off the track vertical centerline (threshold >= ${alignFailPx}px)`,
          {
            role: 'switch',
            axis: 'y',
            offsetPx: round2(dy),
            thumbCenter: { x: round2(hc.x), y: round2(hc.y) },
            trackCenter: { x: round2(tc.x), y: round2(tc.y) },
          },
        );
      }
      continue;
    }

    if (role === 'radio' || role === 'checkbox') {
      let frameEl = el;
      let frameRect = elRect;
      if (hasVisibleText(el)) {
        // Label-inclusive radio/checkbox: locate the compact non-text indicator frame inside.
        const frameCand = desc.find((d) => {
          if (hasVisibleText(d)) return false;
          const dr = d.getBoundingClientRect();
          return dr.width >= 10 && dr.height >= 10 && dr.width <= 44 && dr.height <= 44 && isCompactSquareish(dr, 44) && hasVisualPaint(csOf(d));
        });
        if (!frameCand) continue;
        frameEl = frameCand;
        frameRect = frameCand.getBoundingClientRect();
      }
      if (!isCompactSquareish(frameRect, 56)) continue;

      const innerDesc = visibleDescendants(frameEl).filter((d) => !hasVisibleText(d));
      // Find the inner dot, checkmark svg, or inner indicator element.
      const indicators = innerDesc.filter((d) => {
        const dr = d.getBoundingClientRect();
        if (dr.width < 2 || dr.height < 2) return false;
        if (d.localName === 'svg') return true;
        if (hasVisualPaint(csOf(d))) return true;
        return false;
      });
      const leafIndicators = indicators.filter(
        (d) => !indicators.some((other) => other !== d && deepContains(d, other)),
      );

      let indBox = null;
      let indTarget = frameEl;
      if (leafIndicators.length === 1) {
        indBox = leafIndicators[0].getBoundingClientRect();
        indTarget = leafIndicators[0];
      } else if (leafIndicators.length === 0) {
        for (const pseudo of ['::after', '::before']) {
          const pb = measureAbsolutePseudoBox(frameEl, pseudo);
          if (pb && pb.width >= 2 && pb.height >= 2 && pb.width <= frameRect.width + 6 && pb.height <= frameRect.height + 6) {
            indBox = pb;
            indTarget = label(frameEl) + pseudo;
            break;
          }
        }
      }
      if (!indBox) continue;

      const fc = rectCenter(frameRect);
      const ic = rectCenter(indBox);
      const dx = Math.abs(ic.x - fc.x);
      const dy = Math.abs(ic.y - fc.y);
      const dist = Math.hypot(dx, dy);
      if (dist >= alignFailPx) {
        pushFinding(
          'violation',
          'micro-aria-alignment',
          'ALN-21',
          'required',
          indTarget,
          `${role} indicator is ${round2(dist)}px off-center (dx=${round2(dx)}px, dy=${round2(dy)}px; threshold >= ${alignFailPx}px)`,
          {
            role,
            dxPx: round2(dx),
            dyPx: round2(dy),
            offsetPx: round2(dist),
            indicatorCenter: { x: round2(ic.x), y: round2(ic.y) },
            frameCenter: { x: round2(fc.x), y: round2(fc.y) },
          },
        );
      }
      continue;
    }

    if (role === 'progressbar') {
      // Skip circular progress rings (square aspect) unless an elongated bar.
      const orientationAttr = el.getAttribute('aria-orientation');
      const vertical = orientationAttr === 'vertical' || (orientationAttr !== 'horizontal' && elRect.height > elRect.width * 2);
      const horizontal = !vertical && elRect.width > elRect.height * 2;
      if (!vertical && !horizontal) continue;

      const barDesc = desc.filter((d) => !hasVisibleText(d) && hasVisualPaint(csOf(d)));
      const leafBars = barDesc.filter((d) => !barDesc.some((other) => other !== d && deepContains(d, other)));
      if (leafBars.length !== 1) continue;
      const fillRect = leafBars[0].getBoundingClientRect();
      const tc = rectCenter(elRect);
      const fc = rectCenter(fillRect);
      const crossDelta = vertical ? Math.abs(fc.x - tc.x) : Math.abs(fc.y - tc.y);
      if (crossDelta >= alignFailPx) {
        pushFinding(
          'violation',
          'micro-aria-alignment',
          'ALN-21',
          'required',
          leafBars[0],
          `Progressbar fill is ${round2(crossDelta)}px off the track ${vertical ? 'vertical' : 'horizontal'} centerline (threshold >= ${alignFailPx}px)`,
          {
            role: 'progressbar',
            axis: vertical ? 'x' : 'y',
            offsetPx: round2(crossDelta),
          },
        );
      }
    }
  }

  // =========================================================================
  // LAYER 1 · CHECK 2: Single-SVG / single-symbol compact button centering
  // + LAYER 2 · ADVISORY 2: Compact box-model padding hijack clues
  // =========================================================================
  const COMPACT_BTN_SEL = 'button, [role="button"]';
  const COMPACT_CTRL_SEL = 'button, [role="button"], [role="slider"], [role="switch"], [role="radio"], [role="checkbox"]';

  for (const el of activeElements) {
    if (!el.matches?.(COMPACT_CTRL_SEL)) continue;
    if (!visible(el) || isVisuallyHidden(el)) continue;

    const r = el.getBoundingClientRect();
    const cs = csOf(el);
    const isCompact = r.width >= 10 && r.height >= 10 && r.width <= 64 && r.height <= 64;
    if (!isCompact) continue;

    const ratio = Math.max(r.width, r.height) / Math.min(r.width, r.height);
    const inner = innerBorderBox(el);
    const innerCenter = rectCenter(inner);

    // Determine single-SVG or single-symbol content for compact buttons.
    let singleContentKind = null;
    let contentRect = null;
    let contentDesc = '';

    if (el.matches?.(COMPACT_BTN_SEL) && ratio <= 2.2) {
      const textNodes = visibleTextNodes(el);
      const joinedText = textNodes.map((n) => n.textContent.trim()).join('');
      const codePoints = [...joinedText];
      const svgs = visibleDescendants(el).filter((d) => d.localName === 'svg');
      const imgs = visibleDescendants(el).filter((d) => d.localName === 'img');

      if (joinedText.length === 0 && svgs.length === 1 && imgs.length === 0) {
        // Ignore if there are other non-wrapper painted sibling elements (except corner position:absolute badges).
        const svg = svgs[0];
        const otherPainted = visibleDescendants(el).filter(
          (d) =>
            d !== svg &&
            !deepContains(d, svg) &&
            !deepContains(svg, d) &&
            hasVisualPaint(csOf(d)) &&
            csOf(d).position !== 'absolute',
        );
        if (otherPainted.length === 0) {
          singleContentKind = 'svg';
          contentRect = svg.getBoundingClientRect();
          contentDesc = 'SVG icon';
        }
      } else if (svgs.length === 0 && imgs.length === 0 && textNodes.length === 1 && codePoints.length >= 1 && codePoints.length <= 2) {
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(textNodes[0]);
        const rr = range.getBoundingClientRect();
        if (rr.width >= 1 && rr.height >= 1) {
          singleContentKind = 'symbol';
          contentRect = rr;
          contentDesc = `symbol "${joinedText}"`;
        }
      }
    }

    // Check 2 (Layer 1 required): off-center or boundary overflow on single-icon / single-symbol button.
    if (singleContentKind && contentRect) {
      const cc = rectCenter(contentRect);
      const dx = Math.abs(cc.x - innerCenter.x);
      const dy = Math.abs(cc.y - innerCenter.y);
      const offset = Math.hypot(dx, dy);

      const overLeft = inner.left - contentRect.left;
      const overRight = contentRect.right - inner.right;
      const overTop = inner.top - contentRect.top;
      const overBottom = contentRect.bottom - inner.bottom;
      const maxOverflow = Math.max(overLeft, overRight, overTop, overBottom);

      // Single SVG uses 2.0px threshold; text glyph line-boxes have slight font ascent/descent
      // variance (~1-1.8px depending on typeface), so require >= 2.5px center offset or >= 1.5px protrusion.
      const centerThreshold = singleContentKind === 'svg' ? alignFailPx : Math.max(alignFailPx, 2.5);
      const overflowThreshold = 1.5;

      if (offset >= centerThreshold || maxOverflow >= overflowThreshold) {
        const reasons = [];
        if (offset >= centerThreshold) reasons.push(`off-center by ${round2(offset)}px (dx=${round2(dx)}px, dy=${round2(dy)}px)`);
        if (maxOverflow >= overflowThreshold) reasons.push(`protrudes ${round2(maxOverflow)}px past button inner boundary`);
        pushFinding(
          'violation',
          'micro-icon-button-centering',
          'ALN-21',
          'required',
          el,
          `Compact button ${contentDesc} is ${reasons.join(' and ')}`,
          {
            contentKind: singleContentKind,
            dxPx: round2(dx),
            dyPx: round2(dy),
            offsetPx: round2(offset),
            maxOverflowPx: round2(maxOverflow),
            buttonBoxPx: { width: round2(r.width), height: round2(r.height) },
          },
        );
      }
    }

    // Layer 2 Advisory 2: CSS padding box-model hijack detection on compact controls.
    const pL = px(cs.paddingLeft);
    const pR = px(cs.paddingRight);
    const pT = px(cs.paddingTop);
    const pB = px(cs.paddingBottom);
    const bL = px(cs.borderLeftWidth);
    const bR = px(cs.borderRightWidth);
    const bT = px(cs.borderTopWidth);
    const bB = px(cs.borderBottomWidth);

    const contentW = Math.max(0, r.width - pL - pR - bL - bR);
    const contentH = Math.max(0, r.height - pT - pB - bT - bB);
    const innerMeasure = contentRect || (() => {
      const kids = visibleDescendants(el);
      if (kids.length === 1) return kids[0].getBoundingClientRect();
      return null;
    })();

    const starvedX = contentW <= 2 && innerMeasure && innerMeasure.width > contentW + 2;
    const starvedY = contentH <= 2 && innerMeasure && innerMeasure.height > contentH + 2;
    const dominantSqueezeX = pL + pR > r.width * 0.6 && innerMeasure && innerMeasure.width > contentW + 2;
    const dominantSqueezeY = pT + pB > r.height * 0.6 && innerMeasure && innerMeasure.height > contentH + 2;
    const asymSkew =
      Boolean(singleContentKind) && (Math.abs(pL - pR) >= 6 || Math.abs(pT - pB) >= 6);

    if (starvedX || starvedY || dominantSqueezeX || dominantSqueezeY || asymSkew) {
      const clues = [];
      if (starvedX || starvedY) {
        clues.push(
          `padding (${round2(pT)}/${round2(pR)}/${round2(pB)}/${round2(pL)}px) collapses content box to ${round2(contentW)}x${round2(contentH)}px inside a ${round2(r.width)}x${round2(r.height)}px control`,
        );
      } else if (dominantSqueezeX || dominantSqueezeY) {
        clues.push(
          `padding (${round2(pT)}/${round2(pR)}/${round2(pB)}/${round2(pL)}px) consumes >60% of ${round2(r.width)}x${round2(r.height)}px box and overflows inner content`,
        );
      }
      if (asymSkew) {
        clues.push(`asymmetric padding (${round2(pT)}/${round2(pR)}/${round2(pB)}/${round2(pL)}px) skews compact icon/symbol center`);
      }
      pushFinding(
        'advisory',
        'css-padding-box-hijack',
        'ALN-21',
        'advisory',
        el,
        `Possible global CSS padding override: ${clues.join('; ')}. Verify utility/reset specificity on this compact control.`,
        {
          paddingPx: { top: round2(pT), right: round2(pR), bottom: round2(pB), left: round2(pL) },
          boxPx: { width: round2(r.width), height: round2(r.height) },
          contentBoxPx: { width: round2(contentW), height: round2(contentH) },
        },
      );
    }
  }

  // =========================================================================
  // LAYER 1 · CHECK 3: overflow: hidden / clip accidental tip/edge shaving
  // =========================================================================
  const MICRO_INTERACTIVE_SEL =
    'button, [role="button"], [role="slider"], [role="switch"], [role="radio"], [role="checkbox"], [role="progressbar"], [role="tab"], input:not([type="hidden"]), a[href]';

  const checkAncestorOverflowClip = (targetEl, targetName, box, startParent, rotatedFlag) => {
    let steps = 0;
    for (let p = startParent; p && p.nodeType === 1 && steps < 6; p = parentAcrossShadow(p), steps++) {
      if (p === p.ownerDocument?.body || p === p.ownerDocument?.documentElement) break;
      if (p.ownerDocument !== targetEl.ownerDocument) break;
      if (isVisuallyHidden(p)) return;
      const pcs = csOf(p);
      const clipXOn = /^(hidden|clip)$/.test(pcs.overflowX);
      const clipYOn = /^(hidden|clip)$/.test(pcs.overflowY);
      if (!clipXOn && !clipYOn) continue;

      // Skip collapsed accordions / zero-size hidden wrappers.
      if (p.clientWidth < 4 || p.clientHeight < 4) continue;
      // Skip intentional text ellipsis / line-clamp containers when target is not rotated.
      const isEllipsis = !rotatedFlag && pcs.textOverflow === 'ellipsis' && clipXOn;
      const isLineClamp =
        !rotatedFlag &&
        pcs.webkitLineClamp &&
        pcs.webkitLineClamp !== 'none' &&
        parseInt(pcs.webkitLineClamp, 10) > 0 &&
        clipYOn;
      if (isEllipsis && isLineClamp) continue;

      const pr = p.getBoundingClientRect();
      const margin = pcs.overflowX === 'clip' || pcs.overflowY === 'clip' ? Math.max(0, px(pcs.overflowClipMargin)) : 0;
      const clipLeft = pr.left + p.clientLeft - (pcs.overflowX === 'clip' ? margin : 0);
      const clipTop = pr.top + p.clientTop - (pcs.overflowY === 'clip' ? margin : 0);
      const clipRight = pr.left + p.clientLeft + p.clientWidth + (pcs.overflowX === 'clip' ? margin : 0);
      const clipBottom = pr.top + p.clientTop + p.clientHeight + (pcs.overflowY === 'clip' ? margin : 0);

      // Must actually intersect the clipping box (ignore completely off-screen carousel/drawer slides).
      const intersects =
        box.right > clipLeft + 0.5 &&
        box.left < clipRight - 0.5 &&
        box.bottom > clipTop + 0.5 &&
        box.top < clipBottom - 0.5;
      if (!intersects) continue;

      const cutLeft = clipXOn && !isEllipsis ? Math.max(0, clipLeft - box.left) : 0;
      const cutRight = clipXOn && !isEllipsis ? Math.max(0, box.right - clipRight) : 0;
      const cutTop = clipYOn && !isLineClamp ? Math.max(0, clipTop - box.top) : 0;
      const cutBottom = clipYOn && !isLineClamp ? Math.max(0, box.bottom - clipBottom) : 0;
      const maxCut = Math.max(cutLeft, cutRight, cutTop, cutBottom);

      if (maxCut >= clipFailPx) {
        const sides = [];
        if (cutTop >= clipFailPx) sides.push(`top ${round2(cutTop)}px`);
        if (cutRight >= clipFailPx) sides.push(`right ${round2(cutRight)}px`);
        if (cutBottom >= clipFailPx) sides.push(`bottom ${round2(cutBottom)}px`);
        if (cutLeft >= clipFailPx) sides.push(`left ${round2(cutLeft)}px`);
        pushFinding(
          'violation',
          'micro-overflow-clipping',
          'ALN-21',
          'required',
          targetName,
          `${rotatedFlag ? 'Rotated micro-element' : 'Micro-control geometry'} clipped by ${label(p)} (overflow: ${pcs.overflowX}/${pcs.overflowY}) on ${sides.join(', ')} (threshold >= ${clipFailPx}px)`,
          {
            clipper: label(p),
            rotated: rotatedFlag,
            maxCutPx: round2(maxCut),
            cutsPx: {
              top: round2(cutTop),
              right: round2(cutRight),
              bottom: round2(cutBottom),
              left: round2(cutLeft),
            },
          },
        );
        return;
      }
    }
  };

  for (const el of activeElements) {
    if (!visible(el) || isVisuallyHidden(el)) continue;
    const r = el.getBoundingClientRect();
    const cs = csOf(el);
    const rotated = isEffectivelyRotated(cs);

    const isMicroInteractive = el.matches?.(MICRO_INTERACTIVE_SEL) && r.width <= 120 && r.height <= 80;
    const isMicroRotated = rotated && r.width <= 120 && r.height <= 120;
    const isMicroChildIndicator =
      !isMicroInteractive &&
      !isMicroRotated &&
      r.width <= 48 &&
      r.height <= 48 &&
      (el.localName === 'svg' || hasVisualPaint(cs)) &&
      Boolean(closestAcrossShadow(parentAcrossShadow(el), ARIA_MICRO_SEL + ', ' + COMPACT_BTN_SEL));

    if (isMicroInteractive || isMicroRotated || isMicroChildIndicator) {
      checkAncestorOverflowClip(el, label(el), r, parentAcrossShadow(el), rotated);
    }

    // Also check compact positioned ::before / ::after accents on compact interactive/rotated elements.
    if (isMicroInteractive || isMicroRotated || (r.width <= 120 && r.height <= 80 && hasVisualPaint(cs))) {
      for (const pseudo of ['::before', '::after']) {
        const pb = measureAbsolutePseudoBox(el, pseudo);
        if (!pb || pb.width > 64 || pb.height > 64) continue;
        // Start at el itself (catches el's own overflow: hidden clipping its own pseudo accent!).
        checkAncestorOverflowClip(el, label(el) + pseudo, pb, el, pb.rotated || rotated);
      }
    }
  }

  // =========================================================================
  // LAYER 2 · ADVISORY 1: CSS Transforms Level 2 individual `rotate` + `transform: translate*`
  // =========================================================================
  for (const el of activeElements) {
    if (!visible(el) || isVisuallyHidden(el)) continue;
    const cs = csOf(el);
    const indDeg = parseIndividualRotateDeg(cs.rotate);
    if (Math.abs(indDeg % 360) <= 0.5 || Math.abs(Math.abs(indDeg % 360) - 360) <= 0.5) continue;
    const tm = parseTransformMatrix(cs.transform);
    const transDist = Math.hypot(tm.tx, tm.ty);
    if (!tm.hasMatrix || transDist < 0.5) continue;

    pushFinding(
      'advisory',
      'css-rotate-transform-conflict',
      'ALN-21',
      'advisory',
      el,
      `Combines individual CSS 'rotate: ${cs.rotate}' with 'transform' translation (${round2(tm.tx)}px, ${round2(tm.ty)}px). In CSS Transforms Level 2, 'rotate' runs before 'transform', rotating the translation axes and causing drift. Combine both inside a single 'transform: translate(...) rotate(...)' property.`,
      {
        rotate: cs.rotate,
        rotateDeg: round2(indDeg),
        transformTranslatePx: { x: round2(tm.tx), y: round2(tm.ty) },
      },
    );
  }

  coverage.complete = coverage.scannedElements > 0 && coverage.uncoveredSurfaces.length === 0;
  return { scopeMissing: false, violations, advisories, coverage };
}

export function classifyMicroGeometry(raw, { adoptedRules = [] } = {}) {
  const adopted = new Set(adoptedRules ?? []);
  const isAdopted = (item) => adopted.has(item.check) || adopted.has('ALN-21-advisory');

  const violations = [...(raw.violations ?? [])];
  const advisories = [];

  for (const adv of raw.advisories ?? []) {
    if (isAdopted(adv)) {
      violations.push({ ...adv, level: 'required' });
    } else {
      advisories.push(adv);
    }
  }

  return {
    violations,
    advisories,
    coverage: raw.coverage ?? null,
  };
}
