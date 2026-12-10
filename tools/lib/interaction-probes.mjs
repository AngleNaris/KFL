// KFL interaction probes: action-hierarchy (MIN-7), overflow-occlusion, and focus (INT-2).
// Functions passed to page.evaluate are self-contained because Playwright serializes them.

export const COVERAGE_INIT_SCRIPT = `(() => {
  const key = '__kflClosedShadowHosts__';
  if (globalThis[key]) return;
  const closed = new WeakSet();
  Object.defineProperty(globalThis, key, {
    value: closed,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  const orig = Element.prototype.attachShadow;
  if (typeof orig === 'function') {
    Element.prototype.attachShadow = function attachShadow(init) {
      const root = orig.call(this, init);
      if (init && init.mode === 'closed') closed.add(this);
      return root;
    };
  }
})();`;

// Evaluated inside the rendered document.
export function inspectLayout(arg) {
  const opts = typeof arg === 'string' ? { probe: arg } : arg ?? {};
  const probe = opts.probe;
  const scopeSelector = opts.scopeSelector ?? null;
  const modalSelector = opts.modalSelector ?? null;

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

  const deepElementFromPoint = (doc, x, y) => {
    let el = doc.elementFromPoint ? doc.elementFromPoint(x, y) : null;
    const visited = new Set();
    while (el && el.shadowRoot && !visited.has(el)) {
      visited.add(el);
      const inner = el.shadowRoot.elementFromPoint?.(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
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
    return { scopeMissing: true, findings: [], exempted: [], coverage };
  }

  // Collect all elements in scope across open shadow roots and same-origin iframes.
  const collectElements = (roots, count = true) => {
    const list = [];
    const visitedNodes = new Set();
    const visitedShadow = new Set();
    const visitedDocs = new Set();

    const walk = (node) => {
      if (!node || visitedNodes.has(node)) return;
      visitedNodes.add(node);
      if (node.nodeType === 1) {
        list.push(node);
        if (count) {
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
        }
        if (node.shadowRoot && !visitedShadow.has(node.shadowRoot)) {
          visitedShadow.add(node.shadowRoot);
          if (count) coverage.shadowRootsScanned++;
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
            if (count) coverage.framesScanned++;
            walk(frameDoc.body);
          } else if (!frameDoc && count) {
            addUncovered('cross-origin-iframe', label(node), 'Cross-origin or sandboxed iframe cannot be audited by DOM probes');
          }
        }
        for (const child of node.children) walk(child);
      } else if (node.children) {
        for (const child of node.children) walk(child);
      }
    };

    for (const r of roots) walk(r);
    return list;
  };

  // Detect topmost visible active modal root across document + open shadow roots.
  const findActiveModal = (elements) => {
    const modalSel = modalSelector || ':modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-kfl-modal-root]';
    const candidates = elements.filter((e) => e.matches?.(modalSel) && visible(e));
    if (!candidates.length) return null;
    candidates.sort((a, b) => (parseInt(csOf(a).zIndex, 10) || 0) - (parseInt(csOf(b).zIndex, 10) || 0));
    return candidates.at(-1);
  };

  const allScoped = collectElements(scopeRoots);
  const activeModal = findActiveModal(allScoped);
  const activeElements = activeModal ? allScoped.filter((e) => deepContains(activeModal, e)) : allScoped;

  const findings = [];
  const exempted = [];
  const report = (check, ruleId, e, detail, measured) => {
    findings.push({
      check,
      ruleId,
      level: 'required',
      element: label(e),
      detail,
      ...(measured ? { measured } : {}),
    });
  };

  if (probe === 'action-hierarchy') {
    const ACTION_SEL = 'button, [role=button], input[type=button], input[type=submit], input[type=reset], a[data-kfl-action]';
    const OVERFLOW_TEXT_RE = /^(?:⋯|…|\.\.\.|⋮|•••|···|••)$/;
    const OVERFLOW_LABEL_RE = /\b(?:more(?:\s+actions|\s+options)?|overflow|actions\s+menu|options\s+menu)\b|更多(?:操作|选项)?/i;
    const PAGINATION_LABEL_RE = /\b(?:pagination|pager|page\s+navigation)\b|分页|页码/i;

    const isNavigationOrSwitchControl = (e) => {
      if (e.hasAttribute('data-kfl-action') || closestAcrossShadow(e, '[data-kfl-actions]')) return false;
      if (e.matches('[role=tab],[role=radio],[role=option],[role=treeitem],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[aria-current=page]')) {
        return true;
      }
      if (closestAcrossShadow(e, 'nav,[role=navigation],[role=tablist],[data-pagination],.pagination,.pager')) {
        return true;
      }
      for (let cur = parentAcrossShadow(e); cur && cur !== cur.ownerDocument?.body; cur = parentAcrossShadow(cur)) {
        const al = cur.getAttribute?.('aria-label') || '';
        if (al && PAGINATION_LABEL_RE.test(al)) return true;
      }
      return false;
    };

    const isOverflowTrigger = (e) => {
      if (e.hasAttribute('data-kfl-overflow')) return true;
      const hasPopup = e.getAttribute('aria-haspopup');
      if (hasPopup === 'menu' || hasPopup === 'true') return true;
      const text = (e.textContent || '').trim();
      if (OVERFLOW_TEXT_RE.test(text)) return true;
      const aria = (e.getAttribute('aria-label') || e.title || '').trim();
      if (OVERFLOW_LABEL_RE.test(aria) || OVERFLOW_LABEL_RE.test(text)) return true;
      return false;
    };

    const actionEls = [];
    const domExemptSeen = new Set();
    for (const e of activeElements) {
      if (!e.matches?.(ACTION_SEL)) continue;
      if (!visible(e) || isVisuallyHidden(e) || e.getAttribute('aria-hidden') === 'true') continue;
      const exemptHost = closestAcrossShadow(e, '[data-kfl-action-exempt]:not([data-kfl-action-exempt=""])');
      if (exemptHost) {
        if (!domExemptSeen.has(exemptHost)) {
          domExemptSeen.add(exemptHost);
          exempted.push({
            check: 'action-hierarchy',
            ruleId: 'MIN-7',
            level: 'required',
            element: label(exemptHost),
            detail: 'Scoped DOM action-hierarchy exemption declared on element',
            exemption: {
              reason: exemptHost.getAttribute('data-kfl-action-exempt'),
              disposition: 'approved-exception',
              scope: 'element',
              matchedBy: 'data-kfl-action-exempt',
            },
          });
        }
        continue;
      }
      if (isNavigationOrSwitchControl(e)) continue;
      actionEls.push(e);
    }

    const actionSet = new Set(actionEls);
    const countActionsUnder = (container) => {
      let n = 0;
      for (const a of actionSet) {
        if (deepContains(container, a)) n++;
      }
      return n;
    };

    const BOUNDARY_SEL = 'main,section,article,dialog,li,tr,table,tbody,ul,ol,[role=listitem],[role=row],[data-kfl-row],.card,.row,header,footer,aside,form';
    const resolveActionGroup = (e) => {
      const explicit = closestAcrossShadow(e, '[role=toolbar],[data-kfl-actions],[data-kfl-toolbar],.toolbar,.actions,.btn-group,.button-group');
      if (explicit) return explicit;
      let cur = parentAcrossShadow(e);
      // Unwrap single-action wrappers (e.g. tooltip spans, dropdown wrappers) until we hit a
      // shared container holding >= 2 actions or a structural layout boundary.
      while (cur && cur !== cur.ownerDocument?.body && !cur.matches?.(BOUNDARY_SEL)) {
        if (countActionsUnder(cur) >= 2) return cur;
        const next = parentAcrossShadow(cur);
        if (!next || next === next.ownerDocument?.body) break;
        cur = next;
      }
      return cur || parentAcrossShadow(e);
    };

    const groups = new Map();
    const rows = new Map();
    const densityRegions = opts.density ? new Map() : null;

    for (const e of actionEls) {
      const overflow = isOverflowTrigger(e);
      const group = resolveActionGroup(e);
      if (densityRegions && group && !e.disabled && !e.matches('[aria-disabled=true]')) {
        const r = e.getBoundingClientRect(), win = viewOf(e);
        if (r.bottom > 0 && r.right > 0 && r.top < win.innerHeight && r.left < win.innerWidth) {
          if (!densityRegions.has(group)) densityRegions.set(group, { key: label(group), actions: 0, tier1: 0, overflow: 0, repeated: 0 });
          const summary = densityRegions.get(group);
          summary.actions++;
          summary.overflow += Number(overflow);
          summary.tier1 += Number(!overflow && !closestAcrossShadow(e, '[data-kfl-tier="2"],[data-kfl-tier="3"]'));
          summary.repeated += Number(Boolean(closestAcrossShadow(e, 'li,tr,[role=listitem],[role=row],[data-kfl-row],.card,.row')));
        }
      }
      if (group && !overflow) {
        const style = csOf(e);
        const weight = [style.backgroundColor, style.color, style.fontWeight, style.fontSize, style.borderTopWidth].join('|');
        if (!groups.has(group)) groups.set(group, new Map());
        const weights = groups.get(group);
        weights.set(weight, (weights.get(weight) || 0) + 1);
      }

      const row = closestAcrossShadow(e, 'li,tr,article,[role=listitem],[role=row],[data-kfl-row],.card,.row');
      if (!row) continue;
      if (!rows.has(row)) rows.set(row, { nonOverflow: [], overflow: [] });
      if (overflow) rows.get(row).overflow.push(e);
      else rows.get(row).nonOverflow.push(e);
    }

    for (const [group, weights] of groups) {
      for (const count of weights.values()) {
        if (count > 3) {
          report('button-wall', 'MIN-7', group, `${count} equal-weight actions`, { equalWeightActions: count });
        }
      }
    }

    // Extract row subject/title fragments to strip dynamic object names from aria-label.
    const rowContextTokens = (row, rowBtns) => {
      const tokens = [];
      const btnSet = new Set(rowBtns);
      const candidates = row.querySelectorAll('h1,h2,h3,h4,h5,h6,[data-title],.title,.name,td:first-child,th:first-child,strong,span,p');
      for (const el of candidates) {
        if (btnSet.has(el) || [...btnSet].some((b) => deepContains(b, el) || deepContains(el, b))) continue;
        const t = (el.textContent || '').trim();
        if (t.length >= 2 && t.length <= 80) tokens.push(t);
      }
      tokens.sort((a, b) => b.length - a.length);
      return tokens;
    };

    const normalizeAction = (btn, rowTokens) => {
      const explicit = btn.dataset?.kflActionName || btn.dataset?.action;
      if (explicit) {
        const norm = explicit.trim().toLowerCase();
        return { full: norm, verb: norm };
      }
      const visibleText = (btn.textContent || '').trim();
      const aria = (btn.getAttribute('aria-label') || btn.value || btn.title || '').trim();
      // Prefer concise visible button label over item-specific aria-label when available.
      let raw = visibleText && visibleText.length <= 32 ? visibleText : aria || visibleText || label(btn);
      for (const tok of rowTokens) {
        if (tok.length >= 2 && raw.toLowerCase().includes(tok.toLowerCase()) && raw.length > tok.length) {
          const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          raw = raw.replace(new RegExp(escaped, 'gi'), ' ');
        }
      }
      raw = raw
        .replace(/["'“”‘’][^"'“”‘’]+["'“”‘’]/g, ' ')
        .replace(/\b[0-9a-f]{6,}\b/gi, ' ')
        .replace(/#?\d+/g, ' ')
        .replace(/[-—:|/]+$/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

      const asciiWord = raw.match(/^[a-z][a-z0-9_-]*/)?.[0];
      const cjkPrefix = raw.match(/^[\u4e00-\u9fff]{1,2}/)?.[0];
      const verb = asciiWord || cjkPrefix || raw;
      return { full: raw || label(btn), verb: verb || raw || label(btn) };
    };

    const lists = new Map();
    for (const [row, bucket] of rows) {
      // Compliant: 1 primary action + 1 overflow (⋯) trigger (or fewer) is allowed by MIN-7.
      if (bucket.nonOverflow.length < 2) continue;
      const parent = parentAcrossShadow(row);
      if (!parent) continue;
      const tokens = rowContextTokens(row, [...bucket.nonOverflow, ...bucket.overflow]);
      const normalized = bucket.nonOverflow.map((b) => normalizeAction(b, tokens));
      const fullSig = JSON.stringify(normalized.map((n) => n.full).sort());
      const verbSig = JSON.stringify(normalized.map((n) => n.verb).sort());
      if (!lists.has(parent)) lists.set(parent, { full: new Map(), verb: new Map() });
      const entry = lists.get(parent);
      entry.full.set(fullSig, (entry.full.get(fullSig) || 0) + 1);
      entry.verb.set(verbSig, (entry.verb.get(verbSig) || 0) + 1);
    }

    for (const [parent, entry] of lists) {
      let reportedForParent = false;
      for (const [sig, count] of entry.full) {
        if (count >= 2) {
          report('repeated-actions', 'MIN-7', parent, `${count} rows: ${sig}`, { repeatedRows: count, actions: JSON.parse(sig) });
          reportedForParent = true;
        }
      }
      if (!reportedForParent) {
        for (const [sig, count] of entry.verb) {
          if (count >= 2) {
            report('repeated-actions', 'MIN-7', parent, `${count} rows (by action verb): ${sig}`, { repeatedRows: count, actionVerbs: JSON.parse(sig) });
          }
        }
      }
    }

    coverage.complete = coverage.scannedElements > 0 && coverage.uncoveredSurfaces.length === 0;
    return { scopeMissing: false, findings, exempted, coverage, ...(densityRegions ? { regions: [...densityRegions.values()] } : {}) };
  }

  // --- overflow-occlusion --------------------------------------------------
  // Full-page horizontal overflow is ALWAYS checked, even when scopeSelector is set.
  const root = document.scrollingElement || document.documentElement;
  if (root.scrollWidth > root.clientWidth + 1) {
    report('viewport-overflow', 'ALN-17', root, `${root.scrollWidth} > ${root.clientWidth}`, {
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
    });
  }

  // Check popup bounds before intersection/hit testing discards offscreen pixels.
  // A long in-flow document or an in-flow listbox is not a viewport overflow.
  const popup = ':popover-open,dialog[open],[role=menu],[role=listbox],[role=dialog],[role=alertdialog],[role=tooltip],[data-kfl-overlay]';
  const controller = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=option],[tabindex]:not([tabindex="-1"]),[contenteditable=true]';
  const overlayElements = scopeSelector ? collectElements([document.body], false) : allScoped;
  for (const el of overlayElements) {
    const semantic = el.matches(popup);
    const positioned = ['absolute', 'fixed'].includes(csOf(el).position);
    if ((!semantic && !positioned) || !visible(el) || isVisuallyHidden(el)) continue;
    const topLayer = el.matches(':popover-open,:modal');
    if (!positioned && !topLayer && !el.matches('dialog[open],[data-kfl-overlay]')) continue;
    if (!semantic) {
      if (!el.querySelector(controller) || closestAcrossShadow(parentAcrossShadow(el), popup)) continue;
      const anchor = el.offsetParent ?? parentAcrossShadow(el);
      const a = anchor?.getBoundingClientRect();
      const w = viewOf(el);
      if (a && (a.bottom <= 0 || a.top >= w.innerHeight || a.right <= 0 || a.left >= w.innerWidth)) continue;
      if (anchor === el.ownerDocument.body || anchor === el.ownerDocument.documentElement) {
        const bounds = el.getBoundingClientRect();
        if (bounds.top >= w.innerHeight || bounds.left >= w.innerWidth) continue;
      }
    }
    const r = el.getBoundingClientRect();
    const win = viewOf(el);
    const width = Math.min(win.innerWidth, el.ownerDocument.scrollingElement?.clientWidth || win.innerWidth);
    const height = win.innerHeight;
    if (r.width < 1 || r.height < 1) continue;
    // Ignore <=0.5px rounding, but report even fully offscreen visible popups.
    const overflowPx = Object.fromEntries(Object.entries({ left: -r.left, top: -r.top, right: r.right - width, bottom: r.bottom - height })
      .filter(([, v]) => v > 0.5).map(([k, v]) => [k, Math.round(v * 100) / 100]));
    if (Object.keys(overflowPx).length) report('overlay-viewport-overflow', 'ALN-17', el,
      Object.entries(overflowPx).map(([side, amount]) => `${side} exceeds viewport by ${amount}px`).join(', ') + '; fit or flip the popup and scroll its contents locally',
      { bounds: { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, viewport: { width, height }, overflowPx });
  }

  const reportedClip = new Set();
  function clip(e, box, start, isText) {
    if (isVisuallyHidden(e)) return;
    for (let p = start; p && p.nodeType === 1; p = parentAcrossShadow(p)) {
      if (p.ownerDocument !== e.ownerDocument) break;
      const s = csOf(p);
      const ellipsisX = isText && s.textOverflow === 'ellipsis' && /^(hidden|clip)$/.test(s.overflowX);
      const lineClamp =
        isText &&
        s.webkitLineClamp &&
        s.webkitLineClamp !== 'none' &&
        parseInt(s.webkitLineClamp, 10) > 0 &&
        /^(hidden|clip)$/.test(s.overflowY);
      const r = p.getBoundingClientRect();
      const x = r.left + p.clientLeft;
      const y = r.top + p.clientTop;
      const clipX = !ellipsisX && !lineClamp && /^(hidden|clip)$/.test(s.overflowX) && (box.left < x - 1 || box.right > x + p.clientWidth + 1);
      const clipY = !lineClamp && /^(hidden|clip)$/.test(s.overflowY) && (box.top < y - 1 || box.bottom > y + p.clientHeight + 1);
      if (clipX || clipY) {
        const key = `${label(e)}|${label(p)}`;
        if (!reportedClip.has(key)) {
          reportedClip.add(key);
          report('clipped', 'TYP-3', e, 'clipped by ' + label(p), {
            axis: clipX && clipY ? 'both' : clipX ? 'x' : 'y',
            clipper: label(p),
          });
        }
        break;
      }
    }
  }

  // Text clipping across all active elements (including open shadow roots & same-origin iframes).
  for (const el of activeElements) {
    if (!visible(el) || isVisuallyHidden(el) || el.closest?.('script,style,template,noscript')) continue;
    for (const child of el.childNodes) {
      if (child.nodeType !== 3 || !child.textContent.trim()) continue;
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(child);
      for (const box of range.getClientRects()) {
        if (box.width < 1 || box.height < 1) continue;
        clip(el, box, el, true);
      }
    }
  }

  // Control clipping & multi-point occlusion hit testing.
  for (const e of activeElements) {
    if (!e.matches?.(controller)) continue;
    if (!visible(e) || isVisuallyHidden(e) || e.matches(':disabled,[aria-disabled=true]')) continue;
    if (csOf(e).pointerEvents === 'none') continue;
    const r = e.getBoundingClientRect();
    clip(e, r, parentAcrossShadow(e), false);

    const win = viewOf(e);
    let l = Math.max(0, r.left);
    let t = Math.max(0, r.top);
    let b = Math.min(win.innerHeight, r.bottom);
    let rr = Math.min(win.innerWidth, r.right);
    for (let p = parentAcrossShadow(e); p && p.nodeType === 1; p = parentAcrossShadow(p)) {
      if (p.ownerDocument !== e.ownerDocument) break;
      const pcs = csOf(p);
      if (/auto|scroll/.test(pcs.overflowX + pcs.overflowY)) {
        const pr = p.getBoundingClientRect();
        l = Math.max(l, pr.left + p.clientLeft);
        t = Math.max(t, pr.top + p.clientTop);
        rr = Math.min(rr, pr.left + p.clientLeft + p.clientWidth);
        b = Math.min(b, pr.top + p.clientTop + p.clientHeight);
      }
    }
    const vw = rr - l;
    const vh = b - t;
    if (vw < 2 || vh < 2) continue;

    // 9 inscribed sample points (center, 4 cardinals at ±35%, 4 diagonals at ±30%):
    // every point lies strictly inside any inscribed circle/ellipse/pill (max r = 0.424 < 0.5).
    const cx = (l + rr) / 2;
    const cy = (t + b) / 2;
    const clampX = (x) => Math.min(rr - 0.5, Math.max(l + 0.5, x));
    const clampY = (y) => Math.min(b - 0.5, Math.max(t + 0.5, y));
    const rawPts = [
      [cx, cy],
      [cx, cy - 0.35 * vh],
      [cx, cy + 0.35 * vh],
      [cx - 0.35 * vw, cy],
      [cx + 0.35 * vw, cy],
      [cx - 0.3 * vw, cy - 0.3 * vh],
      [cx + 0.3 * vw, cy - 0.3 * vh],
      [cx - 0.3 * vw, cy + 0.3 * vh],
      [cx + 0.3 * vw, cy + 0.3 * vh],
    ];
    const pts = [];
    const ptKeys = new Set();
    for (const [rx, ry] of rawPts) {
      const x = clampX(rx);
      const y = clampY(ry);
      const k = `${Math.round(x)},${Math.round(y)}`;
      if (!ptKeys.has(k)) {
        ptKeys.add(k);
        pts.push([x, y]);
      }
    }

    let selfHits = 0;
    const fgBlockers = [];
    let firstHit = null;
    for (const [x, y] of pts) {
      const hit = deepElementFromPoint(e.ownerDocument, x, y);
      if (!firstHit && hit) firstHit = hit;
      const isSelf = Boolean(hit && (hit === e || deepContains(e, hit) || hit.closest?.('label')?.control === e));
      if (isSelf) {
        selfHits++;
      } else if (hit && !deepContains(hit, e)) {
        fgBlockers.push(hit);
      }
    }

    if (selfHits === 0 || fgBlockers.length >= 2) {
      const blocker = fgBlockers[0] || firstHit;
      report(
        'occluded',
        'INT-4',
        e,
        `${fgBlockers.length || pts.length}/${pts.length} sample points occluded by ${blocker ? label(blocker) : 'nothing'}`,
        {
          totalPoints: pts.length,
          selfHits,
          blockedPoints: fgBlockers.length,
          blocker: blocker ? label(blocker) : null,
        },
      );
    }
  }

  coverage.complete = coverage.scannedElements > 0 && coverage.uncoveredSurfaces.length === 0;
  return { scopeMissing: false, findings, exempted, coverage };
}

export async function inspectFocus(page, opts = {}) {
  const scopeSelector = opts.scopeSelector ?? null;
  const modalSelector = opts.modalSelector ?? null;

  const stateHandle = await page.evaluateHandle(
    ({ scopeSelector, modalSelector }) => {
      const viewOf = (el) => el?.ownerDocument?.defaultView || window;
      const csOf = (el, pseudo) => viewOf(el).getComputedStyle(el, pseudo);

      const parentAcrossShadow = (el) => {
        if (!el) return null;
        if (el.parentElement) return el.parentElement;
        const root = el.getRootNode?.();
        if (root && root.host) return root.host;
        const frame = el.ownerDocument?.defaultView?.frameElement;
        if (frame) return frame;
        return null;
      };

      const deepContains = (ancestor, node) => {
        if (!ancestor || !node) return false;
        if (ancestor === node) return true;
        for (let cur = node; cur; ) {
          if (cur === ancestor) return true;
          if (cur.parentNode) cur = cur.parentNode;
          else if (cur.host) cur = cur.host;
          else if (cur.defaultView?.frameElement) cur = cur.defaultView.frameElement;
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

      const parseShadows = (raw) => {
        if (!raw || raw === 'none') return [];
        const layers = [];
        for (const part of raw.split(/,(?![^()]*\))/)) {
          const trimmed = part.trim();
          if (!trimmed) continue;
          const inset = /\binset\b/i.test(trimmed);
          const colorMatch = trimmed.match(/(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\([^)]*\)/i);
          const color = colorMatch ? colorMatch[0] : '';
          if (color && !isVisibleColor(color)) continue;
          const withoutColor = colorMatch ? trimmed.replace(colorMatch[0], ' ') : trimmed;
          const nums = (withoutColor.match(/-?[\d.]+px/g) ?? []).map(parseFloat);
          if (nums.length < 2) continue;
          const ox = nums[0] ?? 0;
          const oy = nums[1] ?? 0;
          const blur = nums[2] ?? 0;
          const spread = nums[3] ?? 0;
          const key = `${inset ? 'inset|' : ''}${color}|${ox}|${oy}|${blur}|${spread}`;
          layers.push({ ox, oy, blur, spread, inset, color, key });
        }
        return layers;
      };

      const snapshotPseudo = (el, pseudo) => {
        const s = csOf(el, pseudo);
        const visible = !['none', 'normal'].includes(s.content) && s.display !== 'none' && parseFloat(s.opacity) > 0;
        const borderVisible =
          (parseFloat(s.borderTopWidth) > 0 && isVisibleColor(s.borderTopColor)) ||
          (parseFloat(s.borderRightWidth) > 0 && isVisibleColor(s.borderRightColor)) ||
          (parseFloat(s.borderBottomWidth) > 0 && isVisibleColor(s.borderBottomColor)) ||
          (parseFloat(s.borderLeftWidth) > 0 && isVisibleColor(s.borderLeftColor));
        const outlineVisible = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 && isVisibleColor(s.outlineColor);
        const shadows = parseShadows(s.boxShadow);
        const hasPaint = borderVisible || outlineVisible || shadows.length > 0;
        const frame = s.position === 'absolute' && ['top', 'bottom', 'left', 'right'].every((k) => parseFloat(s[k]) <= 2);
        const sig = [
          s.content,
          s.display,
          s.opacity,
          s.borderTopWidth,
          s.borderTopColor,
          s.outlineStyle,
          s.outlineWidth,
          s.outlineColor,
          s.boxShadow,
        ].join('|');
        return { visible, hasPaint, frame, sig };
      };

      const snapshotEl = (el) => {
        const s = csOf(el);
        const outlineWidth = parseFloat(s.outlineWidth) || 0;
        const outlineVisible = s.outlineStyle !== 'none' && outlineWidth > 0 && isVisibleColor(s.outlineColor);
        const borders = [
          parseFloat(s.borderTopWidth) || 0,
          parseFloat(s.borderRightWidth) || 0,
          parseFloat(s.borderBottomWidth) || 0,
          parseFloat(s.borderLeftWidth) || 0,
        ];
        const borderColorsVisible = [
          isVisibleColor(s.borderTopColor),
          isVisibleColor(s.borderRightColor),
          isVisibleColor(s.borderBottomColor),
          isVisibleColor(s.borderLeftColor),
        ];
        return {
          outlineVisible,
          outlineStyle: s.outlineStyle,
          outlineWidth,
          outlineColor: s.outlineColor,
          outlineRaw: s.outline,
          shadows: parseShadows(s.boxShadow),
          shadowRaw: s.boxShadow,
          borders,
          borderColorsVisible,
          pseudo: [snapshotPseudo(el, '::before'), snapshotPseudo(el, '::after')],
        };
      };

      // Save scroll & active element for clean restoration afterwards.
      const prevActive = document.activeElement;
      const savedScrollX = window.scrollX;
      const savedScrollY = window.scrollY;

      // Blur everything so we capture true resting styles.
      const blurDoc = (doc) => {
        try {
          if (doc?.activeElement && typeof doc.activeElement.blur === 'function') doc.activeElement.blur();
        } catch {}
      };
      blurDoc(document);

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
        return { scopeMissing: true, coverage };
      }

      const inScope = (el) => scopeRoots.some((r) => deepContains(r, el));

      // Walk the full document (so Tab cycle and resting baseline cover shadow roots & same-origin iframes).
      const styles = new Map();
      const visitedNodes = new Set();
      const visitedShadow = new Set();
      const visitedDocs = new Set([document]);
      let focusableEstimate = 0;
      const FOCUSABLE_SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[tabindex]:not([tabindex="-1"]),[contenteditable=true]';

      const walk = (node, trackCoverage) => {
        if (!node || visitedNodes.has(node)) return;
        visitedNodes.add(node);
        if (node.nodeType === 1) {
          const isTargetScope = trackCoverage || inScope(node);
          if (isTargetScope) coverage.scannedElements++;
          if (node.matches?.(FOCUSABLE_SEL)) focusableEstimate++;
          styles.set(node, { index: styles.size, snap: snapshotEl(node) });

          const win = viewOf(node);
          if (isTargetScope && win?.__kflClosedShadowHosts__?.has(node)) {
            addUncovered('closed-shadow-root', label(node), 'Closed shadow root cannot be traversed by DOM probes');
          }
          if (isTargetScope && node.localName === 'canvas') {
            const r = node.getBoundingClientRect();
            if (r.width > 0 && r.height > 0 && csOf(node).display !== 'none' && csOf(node).visibility !== 'hidden') {
              addUncovered(
                'canvas',
                label(node),
                `Canvas surface (${Math.round(r.width)}x${Math.round(r.height)}) interior cannot be audited by DOM probes`,
              );
            }
          }
          if (node.shadowRoot && !visitedShadow.has(node.shadowRoot)) {
            visitedShadow.add(node.shadowRoot);
            if (isTargetScope) coverage.shadowRootsScanned++;
            for (const child of node.shadowRoot.children) walk(child, isTargetScope);
          }
          if (node.localName === 'iframe') {
            let frameDoc = null;
            try {
              frameDoc = node.contentDocument;
            } catch {
              frameDoc = null;
            }
            if (frameDoc && frameDoc.body && !visitedDocs.has(frameDoc)) {
              visitedDocs.add(frameDoc);
              blurDoc(frameDoc);
              if (isTargetScope) coverage.framesScanned++;
              walk(frameDoc.body, isTargetScope);
            } else if (!frameDoc && isTargetScope) {
              addUncovered('cross-origin-iframe', label(node), 'Cross-origin or sandboxed iframe cannot be audited by DOM probes');
            }
          }
          for (const child of node.children) walk(child, isTargetScope);
        }
      };

      walk(document.body, !scopeSelector);
      // Re-snapshot after blurring any iframe activeElement.
      for (const [el, entry] of styles) entry.snap = snapshotEl(el);

      // Detect active modal if open.
      const modalSel = modalSelector || ':modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-kfl-modal-root]';
      const modalCandidates = [...styles.keys()].filter((e) => e.matches?.(modalSel) && e.getBoundingClientRect().width > 0 && csOf(e).display !== 'none' && csOf(e).visibility !== 'hidden');
      const activeModal = modalCandidates.at(-1) ?? null;

      return {
        scopeMissing: false,
        styles,
        coverage,
        scopeRoots,
        activeModal,
        focusableEstimate,
        prevActive,
        savedScrollX,
        savedScrollY,
        helpers: { viewOf, csOf, parentAcrossShadow, deepContains, label, snapshotEl },
      };
    },
    { scopeSelector, modalSelector },
  );

  try {
    const meta = await stateHandle.evaluate((st) => ({
      scopeMissing: st.scopeMissing,
      coverage: st.coverage,
      limit: st.scopeMissing ? 0 : Math.min(Math.max(st.focusableEstimate * 2 + 12, 30), 400),
    }));
    if (meta.scopeMissing) {
      return { scopeMissing: true, findings: [], coverage: meta.coverage };
    }

    const seen = new Set();
    const findings = [];
    const seenAncestorViolation = new Set();
    let nullStreak = 0;
    let lastClosedHostIdx = -1;
    let closedHostTabs = 0;

    for (let i = 0; i < meta.limit; i++) {
      await page.keyboard.press('Tab');
      const sample = await stateHandle.evaluate((st) => {
        const { viewOf, parentAcrossShadow, deepContains, label, snapshotEl } = st.helpers;

        const deepActiveElement = (rootDoc) => {
          let cur = rootDoc.activeElement;
          const guard = new Set();
          while (cur && !guard.has(cur)) {
            guard.add(cur);
            if (cur.shadowRoot && cur.shadowRoot.activeElement && cur.shadowRoot.activeElement !== cur) {
              cur = cur.shadowRoot.activeElement;
              continue;
            }
            if (cur.localName === 'iframe') {
              try {
                const innerDoc = cur.contentDocument;
                if (innerDoc && innerDoc.activeElement && innerDoc.activeElement !== innerDoc.body && innerDoc.activeElement !== innerDoc.documentElement) {
                  cur = innerDoc.activeElement;
                  continue;
                }
              } catch {
                // cross-origin iframe
              }
            }
            break;
          }
          return cur;
        };

        const active = deepActiveElement(document);
        if (!active || active === document.body || active === document.documentElement) return null;

        if (!st.styles.has(active)) {
          st.styles.set(active, { index: st.styles.size, snap: null });
        }
        const entry = st.styles.get(active);
        const closedHost = Boolean(viewOf(active)?.__kflClosedShadowHosts__?.has(active));

        const inScope =
          st.scopeRoots.some((r) => deepContains(r, active)) &&
          (!st.activeModal || deepContains(st.activeModal, active));

        const compareDelta = (el, rest) => {
          const cur = snapshotEl(el);
          const checks = [];

          // 1. Visible focus outline added or grown (ignores transparent outline & unchanged resting outline).
          if (
            cur.outlineVisible &&
            (!rest || !rest.outlineVisible || cur.outlineWidth > rest.outlineWidth + 0.1 || cur.outlineStyle !== rest.outlineStyle)
          ) {
            checks.push({
              check: 'focus-outline',
              detail: `${cur.outlineRaw}`,
              measured: { outlineStyle: cur.outlineStyle, outlineWidthPx: cur.outlineWidth, outlineColor: cur.outlineColor },
            });
          }

          // 2. Centered box-shadow ring OR blurred halo (e.g. 0 0 0 3px OR 0 0 4px 0) added/changed on focus.
          const restShadowKeys = new Set((rest?.shadows ?? []).map((s) => s.key));
          const newRingShadows = cur.shadows.filter((s) => {
            if (restShadowKeys.has(s.key)) return false;
            return Math.abs(s.ox) <= 0.5 && Math.abs(s.oy) <= 0.5 && (s.spread > 0 || s.blur > 0);
          });
          if (newRingShadows.length > 0) {
            checks.push({
              check: 'focus-shadow',
              detail: `${cur.shadowRaw}`,
              measured: {
                rings: newRingShadows.map((s) => ({ blurPx: s.blur, spreadPx: s.spread, inset: s.inset, color: s.color })),
              },
            });
          }

          // 3. Border width expansion framing all four sides (border-color-only changes are allowed per INT-2/INT-3).
          if (rest) {
            const allVisible = cur.borders.every((w, idx) => w > 0 && cur.borderColorsVisible[idx]);
            const symmetric =
              Math.abs(cur.borders[0] - cur.borders[2]) <= 0.5 &&
              Math.abs(cur.borders[1] - cur.borders[3]) <= 0.5;
            const grew = cur.borders.some((w, idx) => w > rest.borders[idx] + 0.5);
            const appearedAll4 = allVisible && rest.borders.every((w, idx) => w === 0 || !rest.borderColorsVisible[idx]);
            if (allVisible && symmetric && (grew || appearedAll4)) {
              checks.push({
                check: 'focus-border',
                detail: `border widths changed ${rest.borders.join('/')}px -> ${cur.borders.join('/')}px`,
                measured: { restingBordersPx: rest.borders, focusedBordersPx: cur.borders },
              });
            }
          }

          // 4. Pseudo-element framing the box (::before / ::after).
          for (const idx of [0, 1]) {
            const pCur = cur.pseudo[idx];
            const pRest = rest?.pseudo?.[idx];
            if (pCur.visible && pCur.frame && pCur.hasPaint && (!pRest || pCur.sig !== pRest.sig)) {
              checks.push({
                check: 'focus-pseudo-frame',
                detail: `${idx === 0 ? '::before' : '::after'} focus frame appeared`,
              });
            }
          }

          return checks;
        };

        const ownChecks = inScope ? compareDelta(active, entry.snap) : [];

        // 5. Ancestor :focus-within ring/outline/halo/pseudo-frame detection (within scope).
        const ancestorChecks = [];
        if (inScope) {
          for (let anc = parentAcrossShadow(active); anc && anc.nodeType === 1; anc = parentAcrossShadow(anc)) {
            if (anc === anc.ownerDocument?.body || anc === anc.ownerDocument?.documentElement) continue;
            if (!st.scopeRoots.some((r) => deepContains(r, anc))) break;
            const ancEntry = st.styles.get(anc);
            if (!ancEntry?.snap) continue;
            const ancDeltas = compareDelta(anc, ancEntry.snap);
            if (ancDeltas.length > 0) {
              ancestorChecks.push({
                ancIndex: ancEntry.index,
                element: `${label(anc)} (:focus-within via ${label(active)})`,
                detail: ancDeltas.map((d) => `${d.check}: ${d.detail}`).join('; '),
                measured: { triggeredBy: label(active), subChecks: ancDeltas.map((d) => d.check) },
              });
            }
          }
        }

        return {
          index: entry.index,
          element: label(active),
          closedHost,
          ownChecks,
          ancestorChecks,
        };
      });

      if (!sample) {
        nullStreak++;
        if ((seen.size > 0 && nullStreak >= 2) || nullStreak >= 3) break;
        continue;
      }
      nullStreak = 0;

      if (sample.closedHost) {
        if (sample.index === lastClosedHostIdx) {
          closedHostTabs++;
          if (closedHostTabs > 15) break;
        } else {
          lastClosedHostIdx = sample.index;
          closedHostTabs = 1;
        }
      } else {
        lastClosedHostIdx = -1;
        closedHostTabs = 0;
        if (seen.has(sample.index)) break;
        seen.add(sample.index);
      }

      for (const c of sample.ownChecks) {
        findings.push({
          check: c.check,
          ruleId: 'INT-2',
          level: 'required',
          element: sample.element,
          detail: c.detail,
          ...(c.measured ? { measured: c.measured } : {}),
        });
      }
      for (const ac of sample.ancestorChecks) {
        const key = `${ac.ancIndex}|focus-within-ring`;
        if (seenAncestorViolation.has(key)) continue;
        seenAncestorViolation.add(key);
        findings.push({
          check: 'focus-within-ring',
          ruleId: 'INT-2',
          level: 'required',
          element: ac.element,
          detail: ac.detail,
          ...(ac.measured ? { measured: ac.measured } : {}),
        });
      }
    }

    const finalCoverage = await stateHandle.evaluate((st) => {
      st.coverage.complete = st.coverage.scannedElements > 0 && st.coverage.uncoveredSurfaces.length === 0;
      return st.coverage;
    });

    return { scopeMissing: false, findings, coverage: finalCoverage };
  } finally {
    await stateHandle
      .evaluate((st) => {
        if (st.scopeMissing) return;
        try {
          if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
          if (st.prevActive && st.prevActive !== document.body && typeof st.prevActive.focus === 'function') {
            st.prevActive.focus({ preventScroll: true });
          }
          window.scrollTo({ left: st.savedScrollX, top: st.savedScrollY, behavior: 'instant' });
        } catch {}
      })
      .catch(() => {});
    await stateHandle.dispose().catch(() => {});
  }
}
