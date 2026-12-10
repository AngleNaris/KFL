// Runs inside Playwright's page.evaluate without Node closures.
export function inspectDensity({ density, scopeSelector, modalSelector }) {
  const coverage = { scopeSelector, scannedElements: 0, shadowRootsScanned: 0, framesScanned: 0, uncoveredSurfaces: [], complete: false };
  const seen = new Set(), uncertainty = new Set(), geometry = new Map(), frames = new Map(), limitations = [];
  const label = e => e?.id ? '#' + e.id : e?.localName ?? 'window';
  const note = (kind, e, detail) => {
    const element = label(e), key = kind + '|' + element;
    if (!uncertainty.has(key)) {
      (kind.startsWith('density-') ? limitations : coverage.uncoveredSurfaces).push({ kind, element, detail });
    }
    uncertainty.add(key);
  };
  const regionNames = ['content', 'chrome', 'overlay'];
  const selectors = [...regionNames.flatMap(k => density.regions?.[k] ?? []), ...density.contentUnits, ...density.keyTasks.map(t => t.selector)];
  for (const s of selectors) document.createDocumentFragment().querySelector(s);
  const rect = r => [r.left, r.top, r.right, r.bottom];
  const area = r => r ? (r[2] - r[0]) * (r[3] - r[1]) : 0;
  const intersect = (a, b, clipX = true, clipY = true) => {
    const r = [clipX ? Math.max(a[0], b[0]) : a[0], clipY ? Math.max(a[1], b[1]) : a[1],
      clipX ? Math.min(a[2], b[2]) : a[2], clipY ? Math.min(a[3], b[3]) : a[3]];
    return r[2] > r[0] && r[3] > r[1] ? r : null;
  };
  const css = e => e.ownerDocument.defaultView.getComputedStyle(e);
  const parent = e => e.assignedSlot || e.parentElement || e.getRootNode().host || frames.get(e.ownerDocument);
  const contains = (host, e) => {
    for (let p = e; p; p = parent(p)) if (p === host) return true;
    return false;
  };
  const chain = (el, selector) => {
    for (let p = el; p; p = parent(p)) if (p.matches(selector)) return true;
    return false;
  };
  const topViewport = [0, 0, window.innerWidth, window.innerHeight];
  const offsets = new Map([[document, { x: 0, y: 0, clip: topViewport }]]);
  const offsetRect = (r, { x, y }) => [r[0] + x, r[1] + y, r[2] + x, r[3] + y];

  function inset(bounds, value) {
    const m = /^inset\(([^()]+)\)$/.exec(value);
    if (!m || /\bround\b/.test(m[1])) return undefined;
    const sides = m[1].trim().split(/\s+/);
    if (!sides.length || sides.length > 4 || sides.some(s => !/^-?(?:\d*\.)?\d+(?:px|%)$/.test(s) && s !== '0')) return undefined;
    const spec = [sides[0], sides[1] ?? sides[0], sides[2] ?? sides[0], sides[3] ?? sides[1] ?? sides[0]];
    const [l, t, r, b] = bounds;
    const [dt, dr, db, dl] = spec.map((s, i) => parseFloat(s) * (s.endsWith('%') ? (i % 2 ? r - l : b - t) / 100 : 1));
    return intersect(bounds, [l + dl, t + dt, r - dr, b - db]);
  }

  function box(el) {
    if (geometry.has(el)) return geometry.get(el);
    const off = offsets.get(el.ownerDocument);
    const projected = off && localBox(el, off);
    geometry.set(el, projected || null);
    return projected || null;
  }

  function localBox(el, off) {
    if (!off.clip || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })) return null;
    let r = intersect(rect(el.getBoundingClientRect()), [0, 0, el.ownerDocument.defaultView.innerWidth, el.ownerDocument.defaultView.innerHeight]);
    for (let p = el, depth = 0; p && r && p.ownerDocument === el.ownerDocument; p = parent(p), depth++) {
      if (depth >= 32) {
        note('density-clip-depth', el, 'Clip chain exceeds 32 ancestors');
        break;
      }
      if (p.getAttribute('aria-hidden') === 'true' || p.hasAttribute('inert')) return null;
      const s = css(p);
      if (s.clip === 'rect(0px, 0px, 0px, 0px)') return null;
      if (s.transform !== 'none') {
        const m = new DOMMatrixReadOnly(s.transform);
        if (!m.is2D || m.b || m.c || m.a !== 1 || m.d !== 1) note('density-clip-shape', p, 'Transformed bounds are approximate');
      }
      if (s.clipPath !== 'none') {
        const clipped = inset(rect(p.getBoundingClientRect()), s.clipPath);
        if (clipped === undefined) note('density-clip-shape', p, 'Nonrectangular or unsupported CSS clip path');
        else if (!clipped) return null;
        else r = intersect(r, clipped);
      }
      if (p !== el && r && p !== p.ownerDocument.body && p !== p.ownerDocument.documentElement &&
          (s.overflowX !== 'visible' || s.overflowY !== 'visible')) {
        const pb = p.getBoundingClientRect(), x = pb.left + p.clientLeft, y = pb.top + p.clientTop;
        r = intersect(r, [x, y, x + p.clientWidth, y + p.clientHeight], s.overflowX !== 'visible', s.overflowY !== 'visible');
      }
    }
    return r && intersect(offsetRect(r, off), off.clip);
  }

  const roots = scopeSelector ? [...document.querySelectorAll(scopeSelector)] : [document.body];
  const elements = [];
  const todo = [...roots].reverse();
  while (todo.length) {
    const e = todo.pop();
    if (!e || seen.has(e)) continue;
    if (seen.size >= 25_000) { note('density-element-limit', e, 'DOM density scope exceeded 25000 elements'); break; }
    seen.add(e);
    elements.push(e);
    const win = e.ownerDocument.defaultView;
    const closed = win.__kflClosedShadowHosts__?.has(e);
    if ((closed || /^(canvas|webview|embed|object)$/.test(e.localName)) && box(e)) {
      const kind = closed ? 'closed-shadow-root' : e.localName === 'canvas' ? 'canvas' : e.localName === 'webview' ? 'native-host-bridge' : 'embedded-object';
      note(kind, e, 'The visible interior cannot be measured from the DOM');
    }
    if (e.localName === 'iframe' && box(e)) {
      if (!e.contentDocument?.body) note('cross-origin-iframe', e, 'No same-origin frame document');
      else {
        const own = offsets.get(e.ownerDocument), r = e.getBoundingClientRect();
        frames.set(e.contentDocument, e);
        offsets.set(e.contentDocument, { x: own.x + r.left + e.clientLeft, y: own.y + r.top + e.clientTop, clip: box(e) });
        coverage.framesScanned++;
        todo.push(e.contentDocument.body);
      }
    }
    if (e.shadowRoot) {
      coverage.shadowRootsScanned++;
      for (const child of [...e.shadowRoot.children].reverse()) todo.push(child);
    }
    for (const child of [...e.children].reverse()) todo.push(child);
  }
  coverage.scannedElements = elements.length;
  if (window.chrome?.webview || window.__TAURI__ || window.__TAURI_INTERNALS__ || window.electronAPI || window.ipcRenderer ||
      window.process?.versions?.electron || window.webkit?.messageHandlers) note('native-host-bridge', null, 'OS chrome and native dialogs are outside the DOM');

  function hitAt(x, y) {
    let root = document, el;
    for (let depth = 0; depth < 32; depth++) {
      const hit = root.elementFromPoint?.(x, y);
      if (!hit || hit === el) break;
      el = hit;
      if (el.shadowRoot) { root = el.shadowRoot; continue; }
      const frame = el.localName === 'iframe' && el.contentDocument;
      if (!frame || !offsets.has(frame)) break;
      const off = offsets.get(frame);
      // Shadow-root hit tests use coordinates in that root's viewport.
      const doc = offsets.get(el.ownerDocument);
      x += doc.x - off.x;
      y += doc.y - off.y;
      root = frame;
    }
    return el;
  }
  const modalSel = modalSelector || ':modal,[role=dialog][aria-modal=true],[role=alertdialog][aria-modal=true],[data-kfl-modal-root]';
  const candidates = elements.filter(e => e.matches(modalSel) && box(e));
  const modalRank = e => e.matches(':modal') ? Infinity : Number.parseInt(css(e).zIndex, 10) || 0;
  candidates.sort((a, b) => modalRank(a) === modalRank(b) ? 0 : modalRank(a) - modalRank(b));
  const modal = candidates.reverse().find(e => {
    const r = box(e);
    return contains(e, hitAt((r[0] + r[2]) / 2, (r[1] + r[3]) / 2));
  }) ?? candidates[0];
  const modalShare = modal ? area(box(modal)) / area(topViewport) : 0;
  const inActive = e => !modal || contains(modal, e);
  const active = modal ? elements.filter(inActive) : elements;

  const cap = (list, k) => {
    if (list.length > 4096) note('density-rectangle-limit', null, k + ' exceeded 4096 rectangles');
    return list.slice(0, 4096);
  };
  const collects = (els, list) => els.flatMap(e => {
    const matches = list.filter(s => e.matches(s)), r = matches.length && box(e);
    return r ? [{ r, selectors: matches, e }] : [];
  });
  const collected = Object.fromEntries(regionNames.map(k => [k, cap(collects(k === 'overlay' ? elements : active, density.regions?.[k] ?? []), k)]));
  const units = cap(collects(active, density.contentUnits), 'contentUnits').map(entry => entry.r);
  const painted = e => {
    const s = css(e);
    return s.backgroundImage !== 'none' || !['transparent', 'rgba(0, 0, 0, 0)'].includes(s.backgroundColor) ||
      s.boxShadow !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some(side => parseFloat(s['border' + side + 'Width']) > 0);
  };
  const blockCount = new Set(Object.values(collected).flat().filter(({ e }) => painted(e)).map(({ e }) => e)).size;
  const choices = active.filter(e => {
    if (!e.matches('[role=tab],[role=menuitem],[role=radio],[role=option]') || !box(e)) return false;
    if (e.matches('[role=tab]') && !chain(parent(e) ?? e, '[role=tablist]')) return false;
    return !parent(e) || !chain(parent(e), '[role=tab],[role=menuitem],[role=radio],[role=option]');
  }).length;

  const keyTasks = density.keyTasks.map(({ name, selector }) => {
    const matches = elements.filter(e => e.matches(selector));
    const candidates = matches.filter(e => inActive(e) && box(e));
    const hitOk = candidates.some(e => {
      if (chain(e, ':disabled,[aria-disabled=true],[inert]')) return false;
      const [l, t, r, b] = box(e);
      return [0.2, 0.5, 0.8].some(yy => [0.2, 0.5, 0.8].some(xx => {
        const hit = hitAt(l + xx * (r - l), t + yy * (b - t));
        return hit && contains(e, hit);
      }));
    });
    return { name, selector, present: matches.length > 0, visible: candidates.length > 0, hitOk };
  });
  const scroll = { x: scrollX, y: scrollY };
  // Preserve the reached state. Audit captures a separate scroll signature on either side of the PNG.
  coverage.complete = coverage.scannedElements > 0 && uncertainty.size === 0;
  const regions = Object.fromEntries(regionNames.map(k => [k, collected[k].map(({ e, ...entry }) => entry)]));
  return { coverage, limitations, regions, units, blockCount, choices, keyTasks, modalShare, scroll, viewport: topViewport.slice(2) };
}

// Same function before and after the PNG. Includes scrolled shadow/frame/container nodes.
export function densityScrollStamp() {
  const positions = [];
  const pending = [document];
  let count = 0;
  while (pending.length) {
    const node = pending.pop();
    if (++count > 25_000) return null;
    if (node.nodeType === 9) positions.push([count, node.defaultView?.scrollX, node.defaultView?.scrollY]);
    if (node.scrollTop || node.scrollLeft) positions.push([count, node.scrollLeft, node.scrollTop]);
    if (node.shadowRoot) pending.push(node.shadowRoot);
    if (node.localName === 'iframe' && node.contentDocument) pending.push(node.contentDocument);
    for (let child = node.lastElementChild; child; child = child.previousElementSibling) pending.push(child);
  }
  return { x: scrollX, y: scrollY, positions };
}
