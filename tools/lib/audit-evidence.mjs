// Per-document helpers installed before application JS. Inventory never drives
// controls; only explicit manifest actions earn interaction coverage.
export function installInteractionEvidence() {
  const key = Symbol.for('kfl.interactionEvidence');
  const controls = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex],[contenteditable]:not([contenteditable=false]),' +
    '[role=button],[role=link],[role=tab],[role=checkbox],[role=radio],[role=switch],[role=combobox],[role=textbox],[role=searchbox],' +
    '[role=slider],[role=spinbutton],[role=option],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio]';
  const editable = 'textarea,[contenteditable]:not([contenteditable=false]),input:not([type=hidden],[type=button],[type=reset],[type=submit],[type=image],[type=checkbox],[type=radio],[type=range],[type=color])';
  const popup = ':popover-open,:modal,dialog[open],[role=menu],[role=listbox],[role=dialog],[data-kfl-overlay]';
  const parent = e => e.parentElement ?? e.getRootNode().host ?? e.ownerDocument.defaultView?.frameElement;
  const style = e => e.ownerDocument.defaultView.getComputedStyle(e);
  const rect = e => e.getBoundingClientRect();
  function identify(e) {
    if (!e || e.nodeType !== 1) return null;
    const root = e.getRootNode();
    const segments = [];
    for (let node = e; node; node = node.parentElement) {
      if (node.id && root.querySelectorAll('#' + CSS.escape(node.id)).length === 1) {
        segments.unshift('#' + CSS.escape(node.id));
        break;
      }
      if (node === root.body || node === root.documentElement) {
        segments.unshift(node.localName);
        break;
      }
      let pos = 1;
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) pos++;
      segments.unshift(CSS.escape(node.localName) + ':nth-child(' + pos + ')');
    }
    const path = segments.join(' > ');
    if (root.host) return identify(root.host) + ' >> shadow >> ' + path;
    const frame = root.defaultView?.frameElement;
    return frame ? identify(frame) + ' >> frame >> ' + path : path;
  }
  const isVisible = e => {
    const r = rect(e);
    if (r.width <= 1 || r.height <= 1 || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    for (let p = e; p; p = parent(p)) {
      const s = style(p);
      if (s.clip === 'rect(0px, 0px, 0px, 0px)' || /^inset\((?:50|100)%\)$/.test(s.clipPath)) return false;
    }
    return true;
  };
  const ownControl = e => {
    for (let p = e; p; p = parent(p)) {
      if (p.matches(controls)) return p;
      if (p.control?.matches(controls)) return p.control;
    }
    return null;
  };
  const typeOf = e => e.getAttribute('role') || (e.localName === 'input' ? 'input:' + e.type : e.localName);
  const valueOf = e => typeof e.value === 'string' ? e.value : e.isContentEditable ? e.textContent : '';
  const topAt = (doc, x, y) => {
    let hit = doc.elementFromPoint(x, y);
    for (let child; hit?.shadowRoot && (child = hit.shadowRoot.elementFromPoint?.(x, y)) && child !== hit;) hit = child;
    return hit;
  };
  const reaches = (e, hit) => {
    for (let p = hit; p; p = parent(p)) if (p === e) return true;
    return false;
  };
  function visibleBox(e) {
    const r = rect(e), doc = e.ownerDocument;
    const win = doc.defaultView;
    let left = Math.max(0, r.left), top = Math.max(0, r.top);
    let right = Math.min(doc.scrollingElement?.clientWidth || win.innerWidth, r.right);
    let bottom = Math.min(win.innerHeight, r.bottom);
    for (let p = parent(e); p && p.ownerDocument === doc; p = parent(p)) {
      const s = style(p), b = rect(p);
      if (p === doc.scrollingElement) continue;
      if (s.overflowX !== 'visible') {
        left = Math.max(left, b.left + p.clientLeft);
        right = Math.min(right, b.left + p.clientLeft + p.clientWidth);
      }
      if (s.overflowY !== 'visible') {
        top = Math.max(top, b.top + p.clientTop);
        bottom = Math.min(bottom, b.top + p.clientTop + p.clientHeight);
      }
    }
    return { left, top, right, bottom, fraction: Math.max(0, right - left) * Math.max(0, bottom - top) / (r.width * r.height || 1) };
  }
  function inCapture(e) {
    const b = visibleBox(e);
    if (b.fraction < 0.9) return false;
    let x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2;
    if (!reaches(e, topAt(e.ownerDocument, x, y))) return false;
    for (let frame = e.ownerDocument.defaultView.frameElement; frame; frame = frame.ownerDocument.defaultView.frameElement) {
      const r = rect(frame), clip = visibleBox(frame);
      x += r.left + frame.clientLeft;
      y += r.top + frame.clientTop;
      if (x <= clip.left || x >= clip.right || y <= clip.top || y >= clip.bottom ||
          !reaches(frame, topAt(frame.ownerDocument, x, y))) return false;
    }
    return true;
  }

  function inventory(scope, captured) {
    const found = [];
    const seen = new Set();
    const walk = el => {
      if (seen.has(el)) return;
      seen.add(el);
      if (el.matches(controls) && isVisible(el)) {
        const input = el.matches(editable) || el.getAttribute('role') === 'textbox' || el.getAttribute('role') === 'searchbox';
        found.push({ element: identify(el), type: typeOf(el), input,
          enabled: !el.matches(':disabled,[aria-disabled=true]') && !el.closest('[inert]'),
          populatedScreenshot: Boolean(captured && input && valueOf(el).length && inCapture(el)) });
      }
      if (el.shadowRoot) for (const child of el.shadowRoot.children) walk(child);
      if (el.localName === 'iframe' && isVisible(el) && el.contentDocument?.body) walk(el.contentDocument.body);
      for (const child of el.children) walk(child);
    };
    const roots = scope ? document.querySelectorAll(scope) : [document.body];
    for (const el of roots) walk(el);
    return found;
  }

  const active = doc => {
    let el = doc.activeElement;
    while (el?.shadowRoot?.activeElement || el?.contentDocument?.activeElement) {
      el = el.shadowRoot?.activeElement ?? el.contentDocument?.activeElement;
    }
    return el;
  };
  let pointer = null;
  addEventListener('pointerdown', e => {
    if (e.isTrusted) pointer = { x: e.clientX, y: e.clientY, element: identify(e.composedPath()[0]) };
  }, true);
  function snapshot(nodes) {
    const doc = nodes[0]?.ownerDocument ?? document;
    const describe = e => {
      const r = rect(e), b = visibleBox(e);
      const point = b.fraction > 0 ? { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 } : null;
      const hit = point && topAt(doc, point.x, point.y);
      return {
        element: identify(e), control: identify(ownControl(e)), tag: e.localName, role: e.getAttribute('role'),
        box: { x: r.left, y: r.top, width: r.width, height: r.height }, candidatePoint: point,
        topElement: identify(hit), blocked: Boolean(hit && !reaches(e, hit) && hit.closest('label')?.control !== e),
        visible: isVisible(e), disabled: e.matches(':disabled,[aria-disabled=true]'),
        checked: typeof e.checked === 'boolean' ? e.checked : null, valueLength: valueOf(e).length,
        state: Object.fromEntries(['aria-expanded', 'aria-pressed', 'aria-selected', 'aria-checked', 'aria-current', 'open', 'data-state']
          .filter(a => e.hasAttribute(a)).map(a => [a, e.getAttribute(a)])),
      };
    };
    return {
      matchCount: nodes.length, matches: nodes.slice(0, 5).map(describe),
      activeElement: identify(active(doc)), scroll: { x: doc.defaultView.scrollX, y: doc.defaultView.scrollY },
      openSurfaces: [...doc.querySelectorAll(popup)].filter(isVisible).slice(0, 8).map(identify), pointerDown: pointer,
    };
  }
  globalThis[key] = { inventory, snapshot, clearPointer: () => { pointer = null; } };
}

export const collectInteractionInventory = (page, scope, captured = false) => page.evaluate(
  ({ scope, captured }) => globalThis[Symbol.for('kfl.interactionEvidence')].inventory(scope, captured), { scope, captured },
);

export async function actionSnapshot(page, selector, { resetPointer = false } = {}) {
  try {
    if (selector) return await page.locator(selector).evaluateAll((nodes, reset) => {
      const win = nodes[0]?.ownerDocument.defaultView ?? window;
      const evidence = win[Symbol.for('kfl.interactionEvidence')];
      if (reset) evidence.clearPointer();
      return evidence.snapshot(nodes);
    }, resetPointer);
    return await page.evaluate(reset => {
      const evidence = globalThis[Symbol.for('kfl.interactionEvidence')];
      if (reset) evidence.clearPointer();
      return evidence.snapshot([]);
    }, resetPointer);
  } catch (e) { return { unavailable: e.message }; }
}

export function interactionMatrix(samples) {
  const groups = new Map();
  for (const { row, inventory, actions } of samples) {
    const { route, viewport, theme, scopeSelector } = row;
    const key = JSON.stringify([route, viewport, theme, scopeSelector]);
    if (!groups.has(key)) groups.set(key, { route, viewport, theme, scopeSelector, controls: new Map() });
    const group = groups.get(key);
    for (const item of inventory) {
      const old = group.controls.get(item.element);
      if (!old) group.controls.set(item.element, { ...item, sampled: new Set() });
      else {
        old.enabled ||= item.enabled;
        old.input ||= item.input;
        old.populatedScreenshot ||= item.populatedScreenshot;
      }
    }
    for (const { element, type } of actions) {
      const control = group.controls.get(element);
      if (control) control.sampled.add(type);
    }
  }
  return [...groups.values()].map(({ controls, ...group }) => {
    const entries = [...controls.values()].map(({ sampled, input, ...c }) => ({
      ...c, sampled: ['click', 'hover', 'fill', 'focus'].filter(a => sampled.has(a)),
      populatedScreenshot: input ? c.populatedScreenshot : null,
    }));
    const byAction = Object.fromEntries(['click', 'hover', 'fill', 'focus'].map(a => [a, entries.filter(c => c.sampled.includes(a)).length]));
    return { ...group, total: entries.length, byAction,
      unsampled: entries.filter(c => !c.sampled.length).length,
      unsampledEnabled: entries.filter(c => c.enabled && !c.sampled.length).length,
      inputsWithoutPopulatedScreenshot: entries.filter(c => c.populatedScreenshot === false).length,
      controls: entries };
  });
}

export function advisorySummary(states) {
  const grouped = new Map();
  for (const state of states) for (const probe of Object.values(state.probes)) for (const f of probe.advisories ?? []) {
    const disposition = f.escalation === 'review' ? 'review' : 'discussion-only';
    const ruleId = f.ruleId ?? f.check;
    const key = JSON.stringify([ruleId, disposition]);
    if (!grouped.has(key)) grouped.set(key, { ruleId, level: 'advisory', disposition, count: 0, states: new Set(), checks: new Set() });
    const entry = grouped.get(key);
    entry.count++;
    entry.states.add(JSON.stringify([state.component, state.state]));
    entry.checks.add(f.check);
  }
  return [...grouped.values()].map(({ states, checks, ...entry }) => ({ ...entry, stateCount: states.size, checks: [...checks] }));
}

export function selectedPaintDrift(samples) {
  const families = new Map();
  for (const sample of samples) {
    const { row, paint } = sample;
    for (const item of paint) {
      const key = JSON.stringify([row.route, row.viewport, row.theme, row.scopeSelector, row.geometry, item.family]);
      if (!families.has(key)) families.set(key, new Map());
      const observations = families.get(key);
      if (!observations.has(sample)) observations.set(sample, new Map());
      observations.get(sample).set(JSON.stringify(item.paint), item);
    }
  }
  const findings = [];
  for (const observed of families.values()) {
    const samples = [...observed.entries()].filter(([, variants]) => variants.size === 1)
      .map(([sample, variants]) => [sample, ...variants.values()]);
    if (samples.length < 2 || new Set(samples.map(([, v]) => JSON.stringify(v.paint))).size < 2) continue;
    const variants = samples.map(([{ row }, v]) => ({ component: row.component, state: row.state, element: v.element, paint: v.paint }));
    for (const [sample, v] of samples) findings.push({ ...sample, finding: {
      check: 'selected-state-inconsistent', ruleId: 'REU-9', element: v.element,
      detail: `Selected ${v.family} components render different paint across sampled states; reuse one selected-state visual contract`,
      measured: { variants },
    } });
  }
  return findings;
}
