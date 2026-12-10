// KFL surface inspection and severity classification.
// Runs in the page (inspect) and in Node (classify).

export function inspect({ touch = false, geometry = 'rounded', scopeSelector = null, modalSelector = null, densityTargetSize = 0 } = {}) {
  const out = {
    scopeMissing: false,
    corners: [],
    radius: [],
    circles: [],
    type: [],
    targets: [],
    scrollbars: [],
    warnings: [],
    coverage: {
      scopeSelector: scopeSelector ?? null,
      scannedElements: 0,
      shadowRootsScanned: 0,
      framesScanned: 0,
      uncoveredSurfaces: [],
      complete: false,
    },
  };

  const uncoveredKeys = new Set();
  const addUncovered = (kind, element, detail) => {
    const key = `${kind}|${element}`;
    if (uncoveredKeys.has(key)) return;
    uncoveredKeys.add(key);
    out.coverage.uncoveredSurfaces.push({ kind, element, detail });
  };

  const viewOf = (el) => el?.ownerDocument?.defaultView || window;
  const csOf = (el, pseudo) => viewOf(el).getComputedStyle(el, pseudo);
  const px = (v) => parseFloat(v) || 0;
  const isSvg = (el) => el?.namespaceURI === 'http://www.w3.org/2000/svg';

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

  const shown = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    const cs = csOf(el);
    return cs.display !== 'none' && cs.visibility !== 'hidden' && px(cs.opacity) > 0;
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

  function name(el) {
    const one = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : [...(e.classList ?? [])].slice(0, 2).map((c) => '.' + c).join(''));
    const parts = [];
    for (let e = el; e && e !== e.ownerDocument?.body && parts.length < 3; e = parentAcrossShadow(e)) {
      parts.unshift(one(e));
      if (e.id) break;
    }
    return parts.join(' > ') || el.tagName.toLowerCase();
  }

  // Detect native host bridges if present on the main window.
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
    out.scopeMissing = true;
    return out;
  }

  // Collect all elements recursively across open shadow roots and same-origin iframes.
  const allElements = [];
  const visitedNodes = new Set();
  const visitedRoots = new Set();
  const visitedDocs = new Set([document]);

  function collectNode(node) {
    if (!node || visitedNodes.has(node)) return;
    visitedNodes.add(node);

    if (node.nodeType === 1) {
      allElements.push(node);
      out.coverage.scannedElements++;

      const win = viewOf(node);
      if (win?.__kflClosedShadowHosts__?.has(node)) {
        addUncovered('closed-shadow-root', name(node), 'Closed shadow root cannot be traversed by DOM probes');
      }
      if (node.localName === 'canvas' && shown(node)) {
        const r = node.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          addUncovered(
            'canvas',
            name(node),
            `Canvas surface (${Math.round(r.width)}x${Math.round(r.height)}) interior cannot be audited by DOM probes`,
          );
        }
      }
      if ((node.localName === 'webview' || node.localName === 'embed' || node.localName === 'object') && shown(node)) {
        addUncovered(
          node.localName === 'webview' ? 'native-host-bridge' : 'embedded-object',
          name(node),
          `<${node.localName}> surface cannot be audited by DOM probes`,
        );
      }
      if (node.shadowRoot && !visitedRoots.has(node.shadowRoot)) {
        visitedRoots.add(node.shadowRoot);
        out.coverage.shadowRootsScanned++;
        for (const child of node.shadowRoot.children) collectNode(child);
      }
      if (node.localName === 'iframe' && shown(node)) {
        let frameDoc = null;
        try {
          frameDoc = node.contentDocument;
        } catch {
          frameDoc = null;
        }
        if (frameDoc && frameDoc.body && !visitedDocs.has(frameDoc)) {
          visitedDocs.add(frameDoc);
          out.coverage.framesScanned++;
          collectNode(frameDoc.body);
        } else if (!frameDoc) {
          addUncovered('cross-origin-iframe', name(node), 'Cross-origin or sandboxed iframe cannot be audited by DOM probes');
        }
      }
      for (const child of node.children) collectNode(child);
    } else if (node.children) {
      for (const child of node.children) collectNode(child);
    }
  }

  for (const root of scopeRoots) collectNode(root);

  // --- component family inference (avoids utility-class collapse like Tailwind .flex) ---
  const UTILITY_CLASS_RE = /^(?:block|inline|inline-block|flex|inline-flex|grid|inline-grid|contents|table|table-[a-z-]+|flow-root|hidden|static|fixed|absolute|relative|sticky|isolate|isolation-auto|container|group|peer|box-(?:border|content)|flex-[a-z0-9.-]+|grid-[a-z0-9.-]+|col-[a-z0-9.-]+|row-[a-z0-9.-]+|auto-(?:cols|rows)-[a-z0-9.-]+|items-[a-z-]+|justify-[a-z-]+|content-[a-z-]+|self-[a-z-]+|place-[a-z-]+|order-[a-z0-9-]+|gap-[a-z0-9.-]+|space-[xy]-[a-z0-9.-]+|[mp][trblxyse]?-[a-z0-9./-]+|[wh]-[a-z0-9./-]+|min-[wh]-[a-z0-9./-]+|max-[wh]-[a-z0-9./-]+|size-[a-z0-9./-]+|inset(?:-[xy])?-[a-z0-9./-]+|(?:top|right|bottom|left|start|end)-[a-z0-9./-]+|z-[a-z0-9-]+|text-[a-z0-9./-]+|font-[a-z0-9-]+|leading-[a-z0-9.-]+|tracking-[a-z0-9-]+|whitespace-[a-z-]+|break-[a-z-]+|truncate|uppercase|lowercase|capitalize|normal-case|underline|overline|line-through|no-underline|italic|not-italic|antialiased|subpixel-antialiased|bg-[a-z0-9./-]+|from-[a-z0-9./-]+|via-[a-z0-9./-]+|to-[a-z0-9./-]+|border(?:-[trblxyse0-9a-z./-]+)?|rounded(?:-[a-z0-9./-]+)?|ring(?:-[a-z0-9./-]+)?|shadow(?:-[a-z0-9./-]+)?|opacity-[0-9]+|overflow(?:-[xy])?-[a-z-]+|cursor-[a-z-]+|select-[a-z-]+|pointer-events-[a-z-]+|transition(?:-[a-z]+)?|duration-[0-9]+|delay-[0-9]+|ease-[a-z-]+|animate-[a-z-]+|transform(?:-[a-z]+)?|scale(?:-[xy])?-[0-9]+|rotate-[0-9]+|translate-[xy]-[a-z0-9./-]+|skew-[xy]-[0-9]+|origin-[a-z-]+|sr-only|not-sr-only|outline(?:-[a-z0-9-]+)?|divide(?:-[xy]|[a-z0-9-]+)?|fill-[a-z0-9-]+|stroke-[a-z0-9-]+|object-[a-z-]+|aspect-[a-z0-9/]+|shrink(?:-[0-9]+)?|grow(?:-[0-9]+)?|basis-[a-z0-9./-]+|align-[a-z-]+|float-[a-z-]+|clear-[a-z-]+|visible|invisible|collapse|appearance-[a-z-]+|resize(?:-[xy]|-none)?|scroll-[a-z0-9-]+|snap-[a-z-]+|touch-[a-z-]+|will-change-[a-z-]+|accent-[a-z0-9-]+|caret-[a-z0-9-]+|backdrop-[a-z0-9-]+|blur(?:-[a-z0-9]+)?|brightness-[0-9]+|contrast-[0-9]+|drop-shadow(?:-[a-z0-9]+)?|grayscale(?:-[0-9]+)?|invert(?:-[0-9]+)?|saturate-[0-9]+|sepia(?:-[0-9]+)?|list-[a-z-]+|tabular-nums|line-clamp-[0-9]+|prose(?:-[a-z0-9-]+)?)$/;

  function isUtilityClass(cls) {
    if (!cls) return true;
    if (cls.includes(':') || cls.includes('[') || cls.includes(']') || cls.startsWith('!') || cls.startsWith('-')) return true;
    return UTILITY_CLASS_RE.test(cls);
  }

  function inferFamily(el) {
    const sizeSuffix = el.dataset?.size ? `[data-size=${el.dataset.size}]` : '';
    const explicit = el.dataset?.kflFamily || el.dataset?.component || el.dataset?.slot;
    if (explicit) return `family:${explicit}${sizeSuffix}`;

    for (const cls of el.classList ?? []) {
      if (!isUtilityClass(cls)) return '.' + cls + sizeSuffix;
    }

    const tag = el.localName;
    const role = el.getAttribute('role');
    if (tag === 'button' || role === 'button' || (tag === 'input' && /^(button|submit|reset)$/i.test(el.type))) {
      return 'control:button' + sizeSuffix;
    }
    if (tag === 'input') {
      const t = (el.type || 'text').toLowerCase();
      if (t === 'checkbox' || t === 'radio' || t === 'range') return `control:input:${t}${sizeSuffix}`;
      return 'control:input' + sizeSuffix;
    }
    if (tag === 'select') return 'control:select' + sizeSuffix;
    if (tag === 'textarea') return 'control:textarea' + sizeSuffix;
    if (tag === 'dialog' || role === 'dialog' || role === 'alertdialog') return 'surface:dialog' + sizeSuffix;
    if (role === 'tab') return 'control:tab' + sizeSuffix;
    // Generic layout wrappers (div/span/section/etc.) styled purely with utility classes
    // do not share a component family.
    return null;
  }

  // --- corners -------------------------------------------------------------
  const STRAIGHT = /^(bevel|notch|square|superellipse\((0|-?infinity)\))$/;
  const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];

  function shape(cs, w, h) {
    const radii = CORNERS.map((c) => {
      const [a, b = a] = cs.getPropertyValue(`border-${c}-radius`).trim().split(/\s+/);
      const res = (v, base) => (v.endsWith('%') ? (parseFloat(v) / 100) * base : px(v));
      return [res(a, w), res(b, h)];
    });
    const [tl, tr, br, bl] = radii;
    const fit = (len, sum) => (sum > 0 ? len / sum : Infinity);
    const f = Math.min(1, fit(w, tl[0] + tr[0]), fit(w, bl[0] + br[0]), fit(h, tl[1] + bl[1]), fit(h, tr[1] + br[1]));
    const r = radii.map(([x, y]) => [x * f, y * f]);
    const curved = r.map(([x, y], i) => x > 0.5 && y > 0.5 && !STRAIGHT.test(cs.getPropertyValue(`corner-${CORNERS[i]}-shape`).trim()));
    if (!curved.some(Boolean)) return { kind: 'sharp' };
    const straight = [w - r[0][0] - r[1][0], w - r[3][0] - r[2][0], h - r[0][1] - r[3][1], h - r[1][1] - r[2][1]];
    if (curved.every(Boolean) && straight.every((s) => s <= 1)) return { kind: Math.abs(w - h) <= 1 ? 'circle' : 'ellipse' };
    const circular = r.map(([x, y], i) => (curved[i] ? Math.min(x, y) : 0));
    const pill = Math.min(...circular) >= Math.min(w, h) / 2 - 0.5;
    return { kind: pill ? 'pill' : 'rounded', radius: cs.borderRadius, radii: circular };
  }

  // --- radius families and physically concentric corners -----------------
  const rounded = [];
  function recordRadius(el, cs, label) {
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    if (w < 1 || h < 1) return;
    const s = shape(cs, w, h);
    const recipe = CORNERS.map(c => cs.getPropertyValue(`border-${c}-radius`).trim());
    rounded.push({ el, label, kind: s.kind, radii: s.radii ?? [0, 0, 0, 0], recipe, family: inferFamily(el) });
  }

  function checkRadius() {
    const tol = 1;
    const byEl = new Map(rounded.filter(b => b.kind === 'rounded').map((b) => [b.el, b]));
    for (const c of rounded) {
      if (c.kind !== 'rounded') continue;
      let p = null;
      for (let e = parentAcrossShadow(c.el); e && !p; e = parentAcrossShadow(e)) p = byEl.get(e) ?? null;
      if (!p) continue;
      if (c.el.ownerDocument !== p.el.ownerDocument) continue;
      const cr = c.el.getBoundingClientRect();
      const pr = p.el.getBoundingClientRect();
      const insets = [
        [cr.left - pr.left, cr.top - pr.top],
        [pr.right - cr.right, cr.top - pr.top],
        [pr.right - cr.right, pr.bottom - cr.bottom],
        [cr.left - pr.left, pr.bottom - cr.bottom],
      ];
      insets.forEach(([dx, dy], i) => {
        const rp = p.radii[i];
        if (rp <= 0 || dx < -0.5 || dy < -0.5 || dx >= rp || dy >= rp || Math.abs(dx - dy) > tol) return;
        const expected = Math.max(0, rp - (dx + dy) / 2);
        if (Math.abs(c.radii[i] - expected) > tol) {
          out.radius.push({
            check: 'radius-not-concentric',
            element: c.label,
            detail: `${CORNERS[i]} radius ${c.radii[i].toFixed(1)}px inside ${p.label} (${rp.toFixed(1)}px, inset ${((dx + dy) / 2).toFixed(1)}px); concentric is ${expected.toFixed(1)}px`,
            measured: { corner: CORNERS[i], actualPx: Number(c.radii[i].toFixed(1)), expectedPx: Number(expected.toFixed(1)) },
          });
        }
      });
    }
    const families = new Map();
    for (const b of rounded) {
      if (!b.family) continue;
      if (!families.has(b.family)) families.set(b.family, []);
      families.get(b.family).push(b);
    }
    for (const [family, bs] of families) {
      // Use computed recipe, not fitted radii. A token can render at different
      // effective radii when CSS scales it to fit a smaller box.
      const recipes = [...new Set(bs.map(b => b.recipe.join(' / ')))];
      if (recipes.length > 1) {
        out.radius.push({
          check: 'radius-family-mismatch',
          element: family,
          detail: `${bs.length} boxes use ${recipes.join(', ')}; reuse the family radius token or declare an intentional semantic/size variant`,
          measured: { count: bs.length, recipes },
        });
      }
    }
  }

  function checkBox(el, cs, w, h, label) {
    if (w < 1 || h < 1) return;
    const s = shape(cs, w, h);
    if (s.kind === 'rounded' || s.kind === 'pill') {
      out.corners.push({ element: label, detail: `border-radius ${s.radius} on a ${w.toFixed(0)}x${h.toFixed(0)} box`, measured: { borderRadius: s.radius, width: Math.round(w), height: Math.round(h) } });
    } else if (s.kind !== 'sharp') {
      out.circles.push({ element: label, detail: `${s.kind} ${w.toFixed(0)}x${h.toFixed(0)}` });
    }
    if (/\b(inset|rect|xywh)\([^)]*\bround\b/.test(cs.clipPath)) {
      out.corners.push({ element: label, detail: `clip-path ${cs.clipPath}`, measured: { clipPath: cs.clipPath } });
    }
  }

  const warn = (check, ruleId, el, detail, measured) =>
    out.warnings.push({ check, ruleId, element: name(el), detail, ...(measured ? { measured } : {}) });

  // Blink's computed styles for internal WebKit parts can mirror the host.
  // Look for matching author rules instead of mistaking host appearance for a reset.
  const rulesByRoot = new Map();
  function partRules(el, part) {
    const root = el.getRootNode();
    if (!rulesByRoot.has(root)) {
      const rules = [];
      const win = viewOf(el);
      const walk = sheet => {
        if (sheet.disabled || (sheet.media?.mediaText && !win.matchMedia(sheet.media.mediaText).matches)) return;
        let entries;
        try { entries = sheet.cssRules; } catch { return; }
        for (const rule of entries ?? []) {
          if (rule.selectorText?.includes('::')) rules.push(rule);
          if (rule.styleSheet) walk(rule.styleSheet);
          if (rule.media && !win.matchMedia(rule.conditionText).matches) continue;
          if (rule.constructor.name === 'CSSSupportsRule' && !win.CSS.supports(rule.conditionText)) continue;
          // Container/scope/nested-selector conditions cannot be resolved by element.matches().
          if (!rule.selectorText && ['CSSMediaRule', 'CSSSupportsRule', 'CSSLayerBlockRule'].includes(rule.constructor.name)) walk(rule);
        }
      };
      for (const sheet of [...(root.styleSheets ?? []), ...(root.adoptedStyleSheets ?? [])]) walk(sheet);
      rulesByRoot.set(root, rules);
    }
    return rulesByRoot.get(root).filter(rule => rule.selectorText.split(/,(?![^()]*\))/).some(raw => {
      const selector = raw.trim();
      if (!selector.endsWith(part)) return false;
      try { return el.matches(selector.slice(0, -part.length) || '*'); } catch { return false; }
    })).map(rule => rule.style);
  }

  const nativeInputs = new Set(['checkbox', 'radio', 'range', 'color', 'number', 'search', 'date', 'time',
    'datetime-local', 'month', 'week', 'file']);
  const calendarInputs = new Set(['date', 'time', 'datetime-local', 'month', 'week']);
  const accentDocSeen = new Set();
  function checkNative(el, cs) {
    const doc = el.ownerDocument;
    if (!accentDocSeen.has(doc)) {
      accentDocSeen.add(doc);
      if ([doc.documentElement, doc.body].every(node => !csOf(node).accentColor || csOf(node).accentColor === 'auto')) {
        warn('native-accent-fallback', 'RAD-4', doc.documentElement,
          'No global accent-color fallback; set it on :root or body with the semantic accent token');
      }
    }
    const type = el.localName === 'input' ? el.type : '';
    const appearance = cs.appearance;
    const authoredPart = (part, properties) => partRules(el, part).some(style =>
      properties.some(prop => style.getPropertyValue(prop)));
    const hiddenPart = part => {
      const rules = partRules(el, part);
      return ['display', 'appearance', '-webkit-appearance'].some(prop => {
        const declared = rules.filter(style => style.getPropertyValue(prop));
        const latest = declared.filter(style => style.getPropertyPriority(prop) === 'important').at(-1) ?? declared.at(-1);
        return latest?.getPropertyValue(prop) === 'none';
      });
    };
    const issues = [];
    if (el.localName === 'select') {
      const stylablePicker = appearance === 'base-select' && csOf(el, '::picker(select)').appearance === 'base-select';
      if (!el.multiple && el.size <= 1 && (!stylablePicker || !authoredPart('::picker(select)',
        ['background', 'background-color', 'background-image', 'border', 'border-top-style', 'border-radius', 'box-shadow', 'padding', 'padding-top', 'color', 'display']))) {
        warn('native-select-popup', 'RAD-4', el,
          stylablePicker ? 'Dropdown opts into base-select but has no detected author styling for ::picker(select); style the picker and verify its open state' :
            'Native dropdown popup is not self-drawn (appearance:none only restyles the trigger). Use an accessible DOM combobox/listbox, or style both select and ::picker(select) with base-select; verify the open state and document any platform fallback');
      }
      if (geometry === 'square' && !['none', 'base-select'].includes(appearance)) issues.push('native select shell');
    } else if (nativeInputs.has(type) || el.matches('progress,meter')) {
      const customShell = appearance === 'none' || (type === 'number' && appearance === 'textfield');
      if (!customShell) issues.push(`native ${type || el.localName} shell (appearance: ${appearance})`);
      if (type === 'search' && !hiddenPart('::-webkit-search-cancel-button')) {
        issues.push('no explicit reset for ::-webkit-search-cancel-button (native clear ×)');
      }
      if (type === 'number' && appearance !== 'textfield' && !hiddenPart('::-webkit-inner-spin-button')) {
        issues.push('no textfield appearance or ::-webkit-inner-spin-button reset (native stepper)');
      }
      if (calendarInputs.has(type) && !authoredPart('::-webkit-calendar-picker-indicator',
        ['appearance', 'display', 'background-image', 'filter', 'color', 'opacity'])) {
        issues.push('no author styling for ::-webkit-calendar-picker-indicator; verify the visible picker affordance');
      }
      if (type === 'file' && !['::file-selector-button', '::-webkit-file-upload-button'].some(part =>
        authoredPart(part, ['appearance', 'background', 'background-color', 'border', 'border-top-style', 'padding', 'padding-top']))) {
        issues.push('no author styling for ::file-selector-button or equivalent custom file trigger');
      }
    }
    if (issues.length) warn('native-control-appearance', 'RAD-4', el,
      issues.join('; ') + '. Style the visible control and verify keyboard, filled, and picker states');
  }

  const control = 'button,select,textarea,input:not([type=hidden]),[role=button],[role=combobox],[role=tab],[role=option],[aria-pressed],[data-kfl-chip]';
  const selectState = '[aria-selected],[aria-pressed],[aria-checked],[aria-current],[data-state=selected],[data-state=checked],[data-state=active],input:checked';
  const selectedFamilies = new Map();
  function checkPaint(el, cs) {
    const attrs = /\b(?:fill|stroke|stop-color|flood-color|lighting-color)\s*=\s*(?:"([^"]*)"|'([^']*)')|\b(?:fill|stroke|stop-color|flood-color|lighting-color)\s*:\s*([^;}"']+)/gi;
    const colors = new Set();
    const addColor = value => {
      const s = value.trim();
      if (!s || /^(?:currentcolor|transparent|inherit|initial|unset|revert(?:-layer)?|context-(?:fill|stroke))$/i.test(s)) return;
      if (viewOf(el).CSS.supports('color', s)) colors.add(s);
    };
    const imageProps = ['backgroundImage', 'maskImage', 'borderImageSource', 'listStyleImage', 'content'];
    const urls = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)]*))\s*\)/gi;
    const images = [cs];
    if (!isSvg(el)) for (const pseudo of ['::before', '::after']) {
      const ps = csOf(el, pseudo);
      if (!['none', 'normal'].includes(ps.content) && ps.display !== 'none') images.push(ps);
    }
    const src = el.localName === 'img' ? el.currentSrc || el.getAttribute('src') || '' : '';
    const candidates = new Set([
      ...[src, ...images.flatMap(style => imageProps.flatMap(prop => [...(style[prop] ?? '').matchAll(urls)]
        .map(m => (m[1] ?? m[2] ?? m[3]).trim().replace(/\\(["'\\])/g, '$1'))))]
        .filter(value => /^data:image\/svg\+xml[;,]/i.test(value)),
    ]);
    for (const uri of candidates) {
      if (uri.length > 65536) continue;
      const comma = uri.indexOf(',');
      let source;
      try { source = /;base64$/i.test(uri.slice(0, comma)) ? atob(decodeURIComponent(uri.slice(comma + 1))) : decodeURIComponent(uri.slice(comma + 1)); }
      catch { continue; }
      for (const match of source.matchAll(attrs)) addColor(match[1] ?? match[2] ?? match[3]);
    }
    if (el.matches(control)) {
      for (const prop of ['color', 'background-color', 'border-top-color', 'accent-color', 'outline-color']) {
        addColor(el.style.getPropertyValue(prop));
      }
    }
    if (colors.size) warn('hardcoded-component-color', 'COL-1', el,
      `Literal paint (${[...colors].join(', ')}) bypasses semantic theme tokens; use token-driven CSS, inline currentColor SVG, or a mask colored by the component token`,
      { colors: [...colors] });
    if (!el.matches(selectState) || !el.matches(control + ',[role=radio],[role=menuitemradio],[role=menuitemcheckbox]')) return;
    const on = el.matches('[data-state=selected],[data-state=checked],[data-state=active],input:checked') ||
      ['aria-selected', 'aria-pressed', 'aria-checked', 'aria-current'].some(a => {
      const value = el.getAttribute(a);
      return value && !['false', 'mixed'].includes(value);
    });
    if (!on || el.matches(':disabled,[aria-disabled=true],:hover,:focus')) return;
    const family = inferFamily(el);
    if (!family) return;
    const key = `${el.getAttribute('role') || el.localName} ${family}`;
    // Compare actual paint, omitting geometry/drift and invisible structural borders.
    const signature = [cs.color, cs.backgroundColor, cs.backgroundImage, cs.fontWeight, cs.boxShadow,
      ...['Top', 'Right', 'Bottom', 'Left'].map(side => px(cs['border' + side + 'Width']) ? cs['border' + side + 'Color'] : '')];
    if (!selectedFamilies.has(key)) selectedFamilies.set(key, []);
    selectedFamilies.get(key).push({ el, signature });
  }

  const active = allElements.filter(el => shown(el) && !isVisuallyHidden(el));
  function checkAlignment() {
    const flow = el => !['absolute', 'fixed'].includes(csOf(el).position);
    const box = el => el.getBoundingClientRect();
    const alignGroups = new Set(active.filter(el => el.matches('main,fieldset,form,section,article,dialog,[role=group],[data-kfl-align]')));
    const toolbarGroups = new Set(active.filter(el => el.matches('header,[role=toolbar],[role=tablist],[data-kfl-row]')));
    const rowBuckets = new Map();
    for (const el of active) {
      if (!el.matches(control) || !flow(el)) continue;
      const parent = parentAcrossShadow(el);
      const group = closestAcrossShadow(parent, 'header,[role=toolbar],[role=tablist],[data-kfl-row]') ?? parent;
      if (!group) continue;
      const s = csOf(group);
      if (!toolbarGroups.has(group) && !(/flex|grid/.test(s.display) && !s.flexDirection.startsWith('column'))) continue;
      const rect = box(el);
      if (rect.width < 12 || rect.height < 12) continue;
      if (!rowBuckets.has(group)) rowBuckets.set(group, []);
      rowBuckets.get(group).push({ el, rect });
    }
    for (const [group, items] of rowBuckets) {
      const rows = [];
      for (const item of items.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left)) {
        const r = item.rect;
        const row = rows.find(xs => xs.every(({ rect: q }) =>
          Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) >= 0.75 * Math.min(r.height, q.height) &&
          Math.min(r.right, q.right) - Math.max(r.left, q.left) <= 0.5));
        if (row) row.push(item);
        else rows.push([item]);
      }
      for (const row of rows) {
        const sizes = new Map();
        for (const item of row) {
          const size = item.el.getAttribute('data-size');
          if (!sizes.has(size)) sizes.set(size, []);
          sizes.get(size).push(item);
        }
        for (const aligned of sizes.values()) {
          const heights = aligned.map(({ rect }) => rect.height);
          const delta = Math.max(...heights) - Math.min(...heights);
          if (delta < 0.95 || delta > 4.05) continue; // Near-miss, not obvious intentional size variants.
          warn('row-control-height-drift', 'ALN-12', group, `Aligned row controls differ by ${delta.toFixed(2)}px; use the shared control height`,
            { deltaPx: delta, controls: aligned.map(({ el, rect }) => ({ element: name(el), heightPx: rect.height })) });
        }
      }
    }
    const activeSet = new Set(active);
    for (const group of alignGroups) {
      const members = [...group.children].flatMap(el => el.localName === 'fieldset' ? [el, ...el.children] : [el])
        .filter(el => activeSet.has(el) && flow(el))
        .map(el => ({ el, rect: box(el) })).filter(({ rect }) => rect.width > 1 && rect.height > 1);
      const r = box(group);
      const limit = group.hasAttribute('data-kfl-align') ? 32 : 20;
      const near = members.filter(({ rect }) => rect.left >= r.left - 1 && rect.left - r.left <= limit && rect.right > r.left + limit);
      if (near.length < 2) continue;
      const offsets = [...new Set(near.map(({ rect }) => Math.round((rect.left - r.left) * 2) / 2))].sort((a, b) => a - b);
      if (offsets.at(-1) - offsets[0] < 1) continue;
      // Compare a vertical stack, not grid columns or aligned left/right actions.
      const stacked = near.some(({ el, rect }) => near.some(({ el: peer, rect: q }) =>
        el !== peer && !el.contains(peer) && !peer.contains(el) && Math.abs(rect.left - q.left) >= 0.95 &&
        (rect.bottom <= q.top + 1 || q.bottom <= rect.top + 1)));
      if (stacked) warn('container-left-edge-drift', 'ALN-12', group,
        `Stacked surfaces start at ${offsets.join(' / ')}px from the same container edge; check wrapper and fieldset insets`,
        { offsetsPx: offsets, elements: near.map(({ el }) => name(el)) });
    }
  }

  const svgRounded = new Map();
  for (const el of active) {
    if (el === el.ownerDocument?.body) continue;
    const cs = csOf(el);
    if (!isSvg(el)) checkNative(el, cs);
    checkPaint(el, cs);
    if (geometry === 'rounded') {
      if (!isSvg(el)) recordRadius(el, cs, name(el));
      continue;
    }
    if (isSvg(el)) {
      if (el.localName === 'svg') continue;
      const root = el.ownerSVGElement;
      const note = (why) => {
        const k = root ?? el;
        if (!svgRounded.has(k)) svgRounded.set(k, new Set());
        svgRounded.get(k).add(why);
      };
      if (el.localName === 'rect') {
        const b = el.getBBox();
        let rx = px(cs.rx);
        let ry = px(cs.ry);
        if (cs.rx === 'auto') rx = ry;
        if (cs.ry === 'auto') ry = rx;
        if ((rx > 0.5 || ry > 0.5) && !(rx >= b.width / 2 - 0.5 && ry >= b.height / 2 - 0.5)) note(`<rect rx=${rx} ry=${ry}>`);
      }
      const stroked = cs.stroke !== 'none' && px(cs.strokeWidth) > 0;
      const open = el.localName === 'path' || el.localName === 'line' || el.localName === 'polyline';
      const cornered = el.localName === 'path' || el.localName === 'polyline' || el.localName === 'polygon' || el.localName === 'rect';
      if (stroked && open && cs.strokeLinecap === 'round') note('stroke-linecap: round');
      if (stroked && cornered && /^(round|arcs)$/.test(cs.strokeLinejoin)) note(`stroke-linejoin: ${cs.strokeLinejoin}`);
      continue;
    }
    checkBox(el, cs, el.offsetWidth, el.offsetHeight, name(el));
    for (const pseudo of ['::before', '::after']) {
      const ps = csOf(el, pseudo);
      if (ps.content === 'none' || ps.content === 'normal' || ps.display === 'none') continue;
      const boxW = px(ps.width) + (ps.boxSizing === 'border-box' ? 0 : px(ps.paddingLeft) + px(ps.paddingRight) + px(ps.borderLeftWidth) + px(ps.borderRightWidth));
      const boxH = px(ps.height) + (ps.boxSizing === 'border-box' ? 0 : px(ps.paddingTop) + px(ps.paddingBottom) + px(ps.borderTopWidth) + px(ps.borderBottomWidth));
      if (ps.width === 'auto' || ps.height === 'auto') {
        if (CORNERS.some((c) => px(ps.getPropertyValue(`border-${c}-radius`)) > 0.5)) {
          out.corners.push({ element: name(el) + pseudo, detail: `border-radius ${ps.borderRadius} on an auto-sized pseudo-element` });
        }
      } else {
        checkBox(el, ps, boxW, boxH, name(el) + pseudo);
      }
    }
  }
  checkAlignment();
  for (const [family, states] of selectedFamilies) {
    const variants = new Set(states.map(s => JSON.stringify(s.signature)));
    if (variants.size > 1) warn('selected-state-inconsistent', 'REU-9', states[0].el,
      `Selected ${family} components use ${variants.size} paint recipes; reuse one selected-state visual contract`,
      { variants: states.map(({ el, signature }) => ({ element: name(el), paint: signature })) });
  }
  out.selectedPaint = [...selectedFamilies].flatMap(([family, states]) =>
    states.map(({ el, signature }) => ({ family, element: name(el), paint: signature })));
  for (const [root, why] of svgRounded) {
    out.corners.push({ element: name(root), detail: `SVG ${[...why].join(', ')}` });
  }
  if (geometry === 'rounded') checkRadius();

  // --- type floors ---------------------------------------------------------
  const CJK = /[⺀-⿟　-ヿ㄀-ㄯ㆐-ㇿ㐀-䶿一-鿿가-힯豈-﫿︰-﹏＀-￯]/;
  const seenType = new Set();
  const scaleOf = (el) => {
    for (let e = el; e && e !== e.ownerDocument?.documentElement; e = parentAcrossShadow(e)) {
      const s = csOf(e);
      if (s.transform !== 'none' || s.scale !== 'none' || (s.zoom && s.zoom !== '1')) {
        const block = el.closest?.('*:not(a, span, em, strong, b, i, code, kbd, small, label)') ?? el;
        return block.offsetWidth > 0 ? block.getBoundingClientRect().width / block.offsetWidth : 1;
      }
    }
    return 1;
  };

  for (const el of allElements) {
    if (el.closest?.('script,style,noscript,template') || !shown(el) || isVisuallyHidden(el)) continue;
    for (const child of el.childNodes) {
      if (child.nodeType !== 3) continue;
      const text = child.textContent.trim();
      if (!text) continue;
      const box = el.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const size = px(csOf(el).fontSize) * (isSvg(el) ? 1 : scaleOf(el));
      const floor = CJK.test(text) ? 12 : 10;
      const key = name(el) + '|' + size.toFixed(1);
      if (size < floor - 0.01 && !seenType.has(key)) {
        seenType.add(key);
        out.type.push({
          element: name(el),
          detail: `${size.toFixed(1)}px under the ${floor}px ${floor === 12 ? 'CJK' : 'Latin'} floor: "${text.slice(0, 40)}"`,
          measured: { renderedPx: Number(size.toFixed(1)), referenceFloorPx: floor },
        });
      }
    }
    if (el.matches?.('input[placeholder], textarea[placeholder]')) {
      const size = px(csOf(el, '::placeholder').fontSize);
      const floor = CJK.test(el.placeholder) ? 12 : 10;
      if (size && size < floor - 0.01) {
        out.type.push({
          element: name(el) + '::placeholder',
          detail: `${size.toFixed(1)}px under the ${floor}px floor`,
          measured: { renderedPx: Number(size.toFixed(1)), referenceFloorPx: floor },
        });
      }
    }
    if (el.localName === 'p' && el.closest?.('main, article') && el.textContent.trim().length > 160 && px(csOf(el).fontSize) < 16) {
      out.warnings.push({
        check: 'long-form-type',
        ruleId: 'TYP-1',
        element: name(el),
        detail: `long-form text at ${csOf(el).fontSize}; primary reading text reference is at least 16px`,
        measured: { fontSize: csOf(el).fontSize },
      });
    }
  }

  // --- scrollbars ----------------------------------------------------------
  const scrollCandidates = [];
  if (!scopeSelector) {
    const rootScrolls = document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth;
    if (rootScrolls) scrollCandidates.push(document.documentElement);
  }
  for (const el of allElements) {
    if (el === el.ownerDocument?.body) continue;
    const cs = csOf(el);
    if (/auto|scroll/.test(cs.overflowX + cs.overflowY)) scrollCandidates.push(el);
  }
  for (const el of scrollCandidates) {
    const cs = csOf(el);
    const wk = csOf(el, '::-webkit-scrollbar');
    if (cs.scrollbarColor === 'auto' && cs.scrollbarWidth === 'auto' && wk.width === 'auto' && wk.height === 'auto') {
      out.scrollbars.push({
        element: el === document.documentElement ? 'html (page scroll)' : name(el),
        detail: 'browser default scrollbar; style it from shared tokens (scrollbar-color/scrollbar-width or ::-webkit-scrollbar)',
      });
    }
  }

  // --- targets (scroll-restoring, modal-aware, shadow-aware) ---------------
  const TARGETS = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=slider], [tabindex]:not([tabindex="-1"])';

  const inRunningText = (a) => {
    if (a.localName !== 'a' || csOf(a).display !== 'inline') return false;
    const block = a.parentElement;
    return Boolean(block && block.textContent.replace(a.textContent, '').trim().length > 0);
  };

  function hitRatio(ownerDoc, set, cx, cy, size) {
    let hits = 0;
    let n = 0;
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        const x = cx - size / 2 + 1 + (i * (size - 2)) / 4;
        const y = cy - size / 2 + 1 + (j * (size - 2)) / 4;
        const hit = deepElementFromPoint(ownerDoc, x, y);
        n++;
        if (hit && set.some((s) => s === hit || deepContains(s, hit))) hits++;
      }
    }
    return hits / n;
  }

  // Resolve active modal root if open (native :modal OR custom ARIA/explicit modal).
  function resolveActiveModal() {
    const candidates = [];
    const selector = modalSelector || ':modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"], [data-kfl-modal-root]';
    for (const el of allElements) {
      if (el.matches?.(selector) && shown(el)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) candidates.push(el);
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      const za = parseInt(csOf(a).zIndex, 10) || 0;
      const zb = parseInt(csOf(b).zIndex, 10) || 0;
      return za - zb;
    });
    return candidates.at(-1);
  }

  const activeModal = resolveActiveModal();
  if (densityTargetSize) out.targetStats = {
    count: 0, under24: 0, under44: 0, under48: densityTargetSize === 48 ? 0 : null,
    failures: { under24: [], under48: [] },
  };
  const targetElements = allElements.filter((el) => {
    if (activeModal && !deepContains(activeModal, el)) return false;
    return el.matches?.(TARGETS);
  });

  // Snapshot ALL scroll positions (windows + scrollable containers) so target sampling
  // never pollutes the reached UI state.
  const savedWindowScrolls = [...visitedDocs].map((doc) => ({
    win: doc.defaultView,
    x: doc.defaultView?.scrollX ?? 0,
    y: doc.defaultView?.scrollY ?? 0,
  }));
  const savedContainerScrolls = [];
  for (const el of allElements) {
    if (el.scrollTop !== 0 || el.scrollLeft !== 0 || /auto|scroll/.test(csOf(el).overflowX + csOf(el).overflowY)) {
      savedContainerScrolls.push({ el, left: el.scrollLeft, top: el.scrollTop });
    }
  }

  try {
    for (const el of targetElements) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true' || closestAcrossShadow(el, '[inert]') || !shown(el) || isVisuallyHidden(el)) continue;
      if (csOf(el).pointerEvents === 'none' || inRunningText(el)) continue;
      const set = [el, ...(el.labels ?? [])].filter((e) => shown(e));
      const boxes = () => set.map((e) => e.getBoundingClientRect()).filter((r) => r.width >= 2 && r.height >= 2);
      const initialBoxes = boxes();
      if (!initialBoxes.length) continue;

      const win = viewOf(el);
      const vpW = win.innerWidth;
      const vpH = win.innerHeight;
      const ownerDoc = el.ownerDocument;
      const best = (list, size) => Math.max(...list.map((r) => hitRatio(ownerDoc, set, (r.left + r.right) / 2, (r.top + r.bottom) / 2, size)));

      let b = initialBoxes;
      const visibleNow = b.some((r) => r.bottom > 0 && r.right > 0 && r.top < vpH && r.left < vpW);
      const pass24 = visibleNow && best(b, 24) >= 0.9;
      if (out.targetStats && visibleNow) {
        const stats = out.targetStats;
        stats.count++;
        if (!pass24) {
          stats.under24++;
          stats.failures.under24.push(name(el));
        }
        if (best(b, 44) < 0.9) stats.under44++;
        if (densityTargetSize === 48 && best(b, 48) < 0.9) {
          stats.under48++;
          stats.failures.under48.push(name(el));
        }
      }
      const passesNow = pass24 && (!touch || best(b, 44) >= 0.9);
      if (!passesNow) {
        const anchor = set.find((e) => {
          const r = e.getBoundingClientRect();
          return r.width >= 2 && r.height >= 2;
        });
        anchor?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        b = boxes();
      }
      if (b.every((r) => r.bottom <= 0 || r.right <= 0 || r.top >= vpH || r.left >= vpW)) continue;
      const own = el.getBoundingClientRect();
      const detail = `${own.width.toFixed(0)}x${own.height.toFixed(0)} visible box`;
      if (best(b, 24) < 0.9) out.targets.push({ element: name(el), size: 24, detail, measured: { widthPx: Math.round(own.width), heightPx: Math.round(own.height) } });
      else if (touch && best(b, 44) < 0.9) out.targets.push({ element: name(el), size: 44, detail, measured: { widthPx: Math.round(own.width), heightPx: Math.round(own.height) } });
    }
  } finally {
    for (const s of savedContainerScrolls) {
      if (typeof s.el.scrollTo === 'function') s.el.scrollTo({ left: s.left, top: s.top, behavior: 'instant' });
      else {
        s.el.scrollLeft = s.left;
        s.el.scrollTop = s.top;
      }
    }
    for (const s of savedWindowScrolls) {
      s.win?.scrollTo({ left: s.x, top: s.y, behavior: 'instant' });
    }
  }

  out.coverage.complete = out.coverage.scannedElements > 0 && out.coverage.uncoveredSurfaces.length === 0;
  return out;
}

export function classify(found, options = false) {
  const opts =
    typeof options === 'boolean'
      ? { standalone: true, strictTouch: options, adoptedRules: [] }
      : { standalone: false, strictTouch: false, adoptedRules: [], ...options };

  const adopted = new Set(opts.adoptedRules ?? []);
  const isAdopted = (ruleId, check) => adopted.has(ruleId) || adopted.has(check);

  const small = (found.targets ?? []).filter((t) => t.size === 24);
  const touchSmall = (found.targets ?? []).filter((t) => t.size === 44);

  const violations = [];
  const advisories = [];

  const push = (item, defaultLevel) => {
    const level = defaultLevel === 'required' || isAdopted(item.ruleId, item.check) ? 'required' : defaultLevel;
    const entry = { ...item, level };
    if (level === 'required') violations.push(entry);
    else advisories.push(entry);
  };

  // Square geometry contract violation is always required when geometry=square emitted it.
  for (const f of found.corners ?? []) {
    push({ check: 'rounded-rectangle', ruleId: 'RAD-4', ...f }, 'required');
  }

  // Radius scale (RAD-5), type floor (TYP-1), target size (INT-11), native scrollbar (SCR-1):
  // In standalone surface CLI they enforce their configured checks; in KFL audit mode they are
  // advisory diagnostics unless explicitly adopted via adoptedRules.
  const heuristicLevel = opts.standalone ? 'required' : 'advisory';

  for (const f of found.radius ?? []) {
    push({ ruleId: 'RAD-5', ...f }, heuristicLevel);
  }
  for (const f of found.type ?? []) {
    push({ check: 'type-floor', ruleId: 'TYP-1', ...f }, heuristicLevel);
  }
  for (const f of small) {
    push({ check: 'target-under-24', ruleId: 'INT-11', ...f }, heuristicLevel);
  }
  for (const f of found.scrollbars ?? []) {
    push({ check: 'default-scrollbar', ruleId: 'SCR-1', ...f }, heuristicLevel);
  }
  for (const f of touchSmall) {
    const touchLevel = opts.strictTouch || isAdopted('INT-11-touch', 'touch-target-under-44') ? 'required' : 'advisory';
    push(
      {
        check: 'touch-target-under-44',
        ruleId: 'INT-11',
        element: f.element,
        detail: opts.standalone && !opts.strictTouch ? `touch target under 44x44 (${f.detail})` : f.detail,
        ...(f.measured ? { measured: f.measured } : {}),
      },
      touchLevel,
    );
  }
  for (const w of found.warnings ?? []) {
    push(
      {
        check: w.check ?? 'surface-advisory',
        ruleId: w.ruleId ?? 'TYP-1',
        element: w.element,
        detail: w.detail,
        ...(w.measured ? { measured: w.measured } : {}),
      },
      'advisory',
    );
  }

  return {
    violations,
    advisories,
    warnings: advisories,
    coverage: found.coverage ?? null,
    circles: found.circles ?? [],
  };
}
