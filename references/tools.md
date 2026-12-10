# Optional KFL tools

Run commands from `tools/` with Node.js 20+. Installed copies include the pinned `playwright-core` driver without bundling or downloading Chromium binaries. To restore a source checkout use `npm ci --ignore-scripts`. The launcher reuses an existing host browser: explicit `KFL_CHROMIUM` or `CHROME_PATH` first, then host Playwright caches, then installed Chrome, Edge or Brave. An invalid explicit path returns exit code 2.

## Grid

Only use the manifest generator when the approved project actually uses this grid contract.
Reuse a project's existing layout system otherwise. The defaults are example values, not universal design rules.

```sh
npm run grid:generate -- grid/demo/demo.manifest.json /absolute/path/to/scratch-output
npm run grid:audit -- --manifest grid/demo/demo.manifest.json --html grid/demo/index.html --viewports 375,768,1440 --json /absolute/path/to/grid-report.json
```

Choose an explicit scratch destination when inspecting generation; do not overwrite an approved project's assets.
`manifest.overlayColor` is validated against a strict CSS color whitelist (hex, standard functional color notations, or CSS named colors) before CSS generation or style injection; invalid values fail with exit code 2 (audit) or 1 (generate). `--url` accepts only `http:`, `https:`, or `file:`.
The audit checks annotated regions and their actual owning grids. Nested local layouts use `data-grid="local"`;
regions without a page span can still declare width bounds. Empty/gutter tracks and local interiors are different constraints.
The fixed measure window is a tool heuristic; it is not a universal CJK text or application-width requirement.
Report that limitation and use project-specific manual/browser evidence where the heuristic does not apply.
See [grid tool details](../tools/grid/README.md).

## Surface

The viewport arguments below illustrate syntax. Replace them with the product's supported window/input matrix; the examples do not add mobile or touch scope.

```sh
npm run surface:audit -- --html /path/to/page.html --viewports 375t,1440 --json /absolute/path/to/surface-report.json
npm run surface:audit -- --html ../examples/components.html --viewports 375t,1440 --geometry square
```

This detects selected type-floor and target-size risks, default browser scrollbars (SCR) and corner geometry.
The scrollbar check covers the page when it scrolls and every element with `overflow: auto|scroll`, hidden ones included,
and passes when the standard `scrollbar-color` or `scrollbar-width` is set or `::-webkit-scrollbar` is sized; it does not judge the thumb's shape or contrast.
Headless Chromium hides scrollbars in screenshots; to inspect them (SCR-4), launch a full Chromium without `--hide-scrollbars`. The default `--geometry rounded`
checks rendered corner recipes within each component family and close nested corners for concentricity. Different
size tiers may share a radius token. The probe cannot infer token provenance or override approved shapes.
The interaction audit treats these checks as advisories unless adopted; the standalone surface audit enforces its configured radius checks.
`--geometry square` is the stricter square contract (`RAD-4`): any rounded rectangle, pill, round SVG cap/join or
rounded clip fails as a required violation. Use it only for a project that explicitly chose square geometry.
Component families resolve in order: explicit `data-kfl-family` / `data-component` / `data-slot`, then the first non-utility semantic class (filtering out atomic/Tailwind layout and style utilities such as `.flex`, `.grid`, `.p-*`, `.rounded-*`), then semantic control type (button, input, select, textarea, dialog, tab); generic utility-only wrappers are not lumped into a shared family.
Target hit-testing snapshots and restores all window and scroll-container positions so sampling never pollutes the measured UI state.
The checker samples hit areas; it is not a complete WCAG conformance engine, keyboard audit or behavior test.
Its type and target thresholds are numerical screening values, not automatic visual mandates. For supported touch
input, inspect actual target accuracy; the 44px reference is advisory unless explicitly adopted. The tools do not assess contextual icon/text choices, actual contrast,
focus visibility or business behavior; inspect those with appropriate real evidence. Preserve native behavior,
approved typography, geometry and icon systems rather than changing them solely to silence a diagnostic.

Exit codes for standalone grid and surface audits: 0 = the configured checks passed, 1 = configured violations, 2 = not tested
(bad input, missing page, unavailable browser). Never report exit 2 as a measured pass or failure. Exit 0 does not
prove the UI is attractive, recognizable or functional; exit 1 does not automatically reject an approved design.
Record the result, requirement level and disposition separately. A justified choice may retain a failing advisory
measurement; do not alter the result or silently downgrade an adopted requirement.

Keep generated reports/screenshots outside the distributed skill. Record command, environment, result, measured scope,
unmeasured requirements and exceptions in the original task ledger. Do not upload private page content without authorization.

## Reference kit boundaries

`examples/` is a local synthetic component specimen, not an approved image package or a production backend.
Its geometry, tokens and data demonstrate one direction; use only parts consistent with the project's approved contract.
Demo feedback and browser storage cannot establish real identity, server persistence or business integration.
Its focus specimens demonstrate restrained palette-compatible cues (INT-3), not a required focus/resting ratio.
Tab through the running components page and inspect the actual result. Its compact icon actions and visible
main-action/navigation labels illustrate semantic choices; they do not require every project control to use
the same treatment.

## Interaction audit

From `tools/`, capture the single JSON document on stdout and wait for process exit.

```sh
node audit.mjs --html page.html --probe all --width 1280 --height 900 --geometry rounded
node audit.mjs --html page.html --probe micro-geometry --micro-crops micro-sheet.png --output-root ./evidence
node audit.mjs --url http://localhost:3000 --probe focus --scope "#settings-panel" --theme dark
node audit.mjs --manifest affected.json --output-root ./evidence --html-root ./dist
node audit.mjs --manifest affected.json --only-state "Search/Filtered@desktop-dark"
node audit.mjs --print-schema
```

Supply exactly one source (`--manifest`, `--html`, or `--url`). Single-page probes accept `all` (default), `overflow-occlusion`, `action-hierarchy`, `micro-geometry`, `surface`, or `focus`. Manifest mode selects `interaction` automatically. Defaults are 1280 × 900 CSS px and `--geometry rounded`.

### CLI options and safety boundaries

| flag | purpose |
| --- | --- |
| `--manifest`, `--html`, `--url` | Exactly one audit source. |
| `--only-state <name>` | Manifest only. A declaration name selects all its viewport/theme variants. An expanded name (as reported) selects one variant. Qualify repeated names as `Component/State`. Missing or ambiguous names are input errors. Unselected routes and screenshot destinations are not opened. |
| `--print-schema` | Prints the input JSON Schema, including actions, assertions, and density, without a source file or browser. Runtime checks also enforce path containment, state kind, unique outputs, and density baseline comparability. |
| `--probe <name>` | `all`, `overflow-occlusion`, `action-hierarchy`, `micro-geometry`, `surface`, `focus`, or `interaction` (auto in manifest mode). |
| `--width`, `--height` | Default viewport dimensions (1280 × 900). |
| `--geometry <rounded\|square>` | Default corner contract (`rounded` by default; `square` enforces zero rounded rectangles under `RAD-4`). |
| `--theme <name>` | Optional theme identifier; dark/light values emulate `prefers-color-scheme`. |
| `--scope <selector>` | Optional CSS `scopeSelector` confining component probes while keeping full-page horizontal overflow detection active. |
| `--output-root <dir>` | Allowed screenshot and contact-sheet output directory (defaults to the manifest directory or cwd). All `screenshot` and `microCrops` paths must be relative, resolve strictly inside `--output-root`, reject symlink traversal via `lstat`/`realpath`, and **refuse to overwrite existing files** unless `--allow-overwrite` is explicitly passed. |
| `--allow-overwrite` | Explicitly permits overwriting existing screenshot / contact-sheet files inside `--output-root`. |
| `--html-root <dir>` | Allowed root for `file:` routes (defaults to the manifest directory or `--html` directory). Routes only allow `http:`, `https:`, and `file:`; `file:` targets must resolve strictly inside `--html-root` with no symlink traversal. |
| `--adopt-rules <csv>` | Promotes named advisory rules/checks (for example `TYP-1,SCR-1,css-rotate-transform-conflict`) to required violations for projects that explicitly adopt them. |
| `--micro-crops <relPath>` | Captures a **3× zoomed micro-control Contact Sheet PNG** (`VER-1b`) inside `--output-root`, obeying the same path, symlink, and no-overwrite safety boundaries as `screenshot`. |
| `--micro-targets <selector>` | Optional CSS selector targeting specific added/modified micro-controls for `--micro-crops`. When omitted, auto-discovers ARIA micro-controls, compact icon/symbol buttons, compact rotated elements, and any `micro-geometry` flagged targets in scope. |
| `--micro-pad <px>` | Bounding-box padding in CSS px around each micro-crop tile (default `24`, range `4–96`). |
| `--micro-scale <n>` | Magnification factor for the contact sheet (default `3`, range `2–4`, rendered at native `n×` DPR via CDP with pixelated fallback). |

### Manifest format

```json
{
  "geometry": "rounded",
  "scopeSelector": "#workspace",
  "exemptions": [
    {
      "rule": "INT-2",
      "check": "focus-outline",
      "component": "LegacyEditor",
      "reason": "Inherited host outline approved in G2 baseline",
      "disposition": "inherited-baseline"
    }
  ],
  "components": [
    {
      "name": "Search",
      "states": [
        {
          "name": "Filtered",
          "kind": "interaction",
          "route": "./index.html",
          "viewports": [{ "width": 1280, "height": 800, "label": "desktop" }],
          "themes": ["light", "dark"],
          "actions": [
            { "type": "fill", "selector": "input", "value": "Ada" }
          ],
          "assertions": [
            { "type": "text", "selector": ".result", "equals": "Ada", "timeoutMs": 3000 }
          ],
          "screenshot": "evidence/search-{viewport}-{theme}.png"
        }
      ]
    }
  ]
}
```

Each state opens its route in a fresh browser context. States can declare or inherit `viewport`/`viewports`, `theme`/`themes`, `geometry`, `scopeSelector`, `modalSelector`, `adoptedRules`, `exemptions`, `microTargets`, `microPad`, `microScale`, and `assertionTimeoutMs` (default 2500 ms). Relative `screenshot` and optional `microCrops` paths resolve inside `--output-root` (supporting `{viewport}` and `{theme}` tokens when multi-expanded) and must be unique across states. Supply at least one observable assertion per manifest state.

- **`kind` (`initial` | `interaction`):** distinguishes static initial renders from real interaction states. Declaring `kind: "interaction"` requires at least one real trigger action (`click`, `fill`, `hover`, `focus`, `key`, `drag`, `wheel`); empty or `wait`-only sequences fail validation (exit 2). Declaring `kind: "initial"` forbids trigger actions. When omitted, `kind` is inferred from whether a real trigger action is present.
- **Actions:** `click`, `hover`, `focus`, `wait` (`selector`), `fill` (`selector`, `value`), `key` (`key`, optional `selector`), `drag` (`selector`, `to`), `wheel` (`dy`, optional `dx` and `selector`). Prefer `key` with Tab plus an observable assertion when verifying keyboard traversal.
- **Assertions:** `visible` / `hidden` (visibility wait), `text` (trimmed `innerText`), `value` (`inputValue`), or `count` (integer element count). `text`, `value`, and `count` perform bounded polling retries (up to `timeoutMs` / `assertionTimeoutMs`) to handle asynchronous React/Vue renders without race flakiness.
- **Exemptions:** optional at manifest, component, or state level. Every entry requires a non-empty `reason` and at least `rule` and/or `check` (plus optional `component`, `selector`, `approvedBy`, `disposition`). Matched findings are never discarded: their raw measurement and exemption basis are preserved in `probes[name].exempted` and excluded from hard `violations`.

### Report v2 contract

The [report JSON Schema](audit-report.schema.json) defines the v2 consumer contract:

- **Envelope:** `schemaVersion` (`2`), `exitCode` (`0`, `1`, or `2`), `states` (array), and `diagnostic` (`null` or object). On successful browser launch, `diagnostic.browser` always records `{ path, version, source }`. On browser/input errors, `diagnostic` records `message` (plus `tool`, `attempts`, and `hint` when browser discovery fails).
- **First-look summary:** `summary.onlyState` identifies a filtered run. `summary.baselineWarnings` explains absent deltas due to a partial content axis. `summary.advisories` folds repeated entries by rule and disposition and includes counts, affected state counts, and check names. Stderr prints one line per rule/disposition (`advisory / discussion-only` or `advisory / review`). The raw per-probe observations remain available on stdout for filtering, exemption evidence, and older consumers.
- **Interaction coverage:** `interactionCoverage` groups by route, viewport, theme, and scope. Each group shows totals, counts for click/hover/fill/focus, unsampled controls, and missing populated captures. Per-control rows report a DOM path, type, whether ever enabled, sampled actions and `populatedScreenshot` (`null` for non-inputs). Successful explicit actions on matched controls earn coverage, not internal focus/target probes or mere existence assertions. Inventory includes controls outside the visible frame and excludes visually hidden proxies. A populated viewport capture requires the input to have a value and be substantially visible and not covered at its center. This is a DOM-backed coverage gap report, not proof of pixel appearance or complete behavior. Back up paths without stable IDs with manifest assertions. Closed/cross-origin/native surfaces remain outside DOM coverage.
- **Per-state fields:** `component`, `state`, `kind` (`"initial"` | `"interaction"`), `route`, `viewport`, `geometry`, `theme`, `scopeSelector`, `exitCode`, `actions`, `assertionCount`, `assertions`, `screenshot` (`null` or `{ path, sha256 }`), `microCrops` (`null` or `{ path, sha256, scale, paddingPx, targetCount, targets }`), `coverage`, `violations` (action/assertion failures), `probes`, and optional `diagnostic`.
- **Failed actions:** stderr and `states[].actions[].diagnostic` show the original locator and match count, before/after bounds, active element, scroll, open surfaces, and target state changes. The center of the visible box is a candidate point, with its topmost hit/possible blocker. `pointerDown` is reported only when actually dispatched. Coordinates are CSS px relative to the target frame. Diagnostic value fields contain lengths rather than entered text.
- **Per-probe fields:** keyed by `overflow-occlusion`, `action-hierarchy`, `micro-geometry`, `surface`, `focus`, and optional `density`. Each contains:
  - `exitCode`: `0` (no unexempted required violations), `1` (one or more required violations), or `2` (incomplete/invalid measurement such as a `scopeSelector` matching 0 elements);
  - `violations`: unexempted `required` findings only (each with `check`, `ruleId`, `level`, `element`, `detail`, and optional `measured`);
  - `advisories`: non-blocking advisory/heuristic diagnostics (such as `TYP-1`, `RAD-5`, `SCR-1`, `INT-11` when not explicitly adopted; never cause `exitCode = 1`);
  - `exempted`: raw findings matched by an approved reasoned exemption (or scoped `data-kfl-action-exempt`), preserving the original measurement alongside `exemption`;
  - `coverage`: `{ scopeSelector, scannedElements, shadowRootsScanned, framesScanned, uncoveredSurfaces, complete }`.
- **Exit code semantics:** `0` = all configured required checks passed, `1` = required violation or unmet action/assertion, `2` = incomplete measurement, empty scope match, security/input violation, or browser unavailability. The highest state exit code wins.

### Measurement scope and probe behavior

Optional [density](density.md) adds three independent axes from the same evidence PNG and declared DOM scene. Use a manifest `density` block or `--density` (`--probe density` for standalone only). Related flags are `--density-baseline`, `--density-max-pixels` (may only lower the hard cap), and `--density-bezel-contour`. Density does not run by default. Read `basis`, `axes`, `comparability`, `evidence` and `review` separately. An unmeasured reading does not alone change the audit exit code.

Probes execute in non-polluting order after capturing the pre-probe screenshot: `overflow-occlusion` (read-only) → `action-hierarchy` (read-only) → `micro-geometry` (read-only) → optional 3× `microCrops` contact sheet (scroll-restoring, JS-isolated composer) → `surface` (scroll-restoring) → `focus` (runs last and restores scroll/focus). All five probes traverse open shadow roots and same-origin iframes and report honest `coverage`; `uncoveredSurfaces` explicitly flags `canvas`, `closed-shadow-root`, `cross-origin-iframe`, `native-host-bridge`, and `embedded-object` surfaces (setting `coverage.complete = false`) so unmeasured surfaces are never mistaken for a clean pass.

- **`micro-geometry` (`ALN-21`) & 3× Contact Sheet (`VER-1b`):** framework-agnostic, three-tier micro-control verification with near-zero false positives:
  - *Layer 1 (`required`):* (a) `micro-aria-alignment` checks concentric/axial alignment on `[role="slider"]`, `[role="switch"]`, `[role="radio"]`, `[role="checkbox"]`, and `[role="progressbar"]` (`<= 1.5px` optical tolerance passes, `>= 2.0px` fails); (b) `micro-icon-button-centering` catches compact single-SVG or single-symbol buttons pushed severely off-center or past their inner border; (c) `micro-overflow-clipping` catches compact interactive controls, child indicators, compact rotated micro-elements, and compact positioned `::before`/`::after` accents clipped by `>= 1.0px` by an `overflow: hidden|clip` ancestor (deliberately tilted non-micro cards like `-2.5° ~ +2.5°` scrapbook tiles are untouched).
  - *Layer 2 (`advisory`, non-blocking unless adopted):* `css-rotate-transform-conflict` flags elements combining individual CSS `rotate` with `transform` translation (CSS Transforms Level 2 rotated-axis shift trap); `css-padding-box-hijack` flags compact controls whose padding collapses the content box or severely skews icon/symbol centering.
  - *Layer 3 (visual inspection fallback):* `--micro-crops` / `microCrops` crops each target's `boundingBox` expanded by `24px` at `3×` DPR into a labeled Contact Sheet PNG for direct pixel inspection alongside full-page screenshots.

- **`focus` (`INT-2`):** compares resting styles against real keyboard `Tab` focused styles across open shadow roots and same-origin iframes using deep active-element resolution (preventing premature termination at shadow hosts). Ignores transparent outlines and unchanged structural borders/shadows; detects visible focus outlines, centered `box-shadow` rings and blurred halos (such as `0 0 4px 0`), symmetric border-width growth, framing pseudo-elements, and ancestor `:focus-within` rings.
- **`action-hierarchy` (`MIN-7`):** excludes semantic navigation and switching controls (`<nav>`, `[role="navigation"]`, `[role="tablist"]`, `[role="tab"]`, pagination, radio/option/menuitem roles). Unwraps single-action wrapper elements when grouping toolbar actions. Permits compliant `1 primary + 1 overflow (⋯ / aria-haspopup="menu" / data-kfl-overflow)` rows while detecting button walls (4+ equal-weight actions) and repeated multi-action rows even when `aria-label` embeds dynamic item names. Preserves `data-kfl-actions`, `data-kfl-row`, `data-kfl-action`, and `data-kfl-action-exempt="reason"`.
- **`overflow-occlusion` (`ALN-17`, `TYP-3`, `INT-4`):** retains full-page horizontal overflow detection under `scopeSelector`. It compares positioned popup bounds against all viewport edges before hit testing, including visible portals outside the scope. Normal vertical page scrolling is not a fault. Exempts intentional ellipsis, line clamp, and visually hidden accessibility elements. Occlusion testing uses nine inscribed samples in the topmost modal when present.
- **`surface`:** see [surface checks](surface-checks.md) for advisory rule IDs, evidence, limits, and how to separate real defects from intentional differences. Square geometry still treats rounded rectangles as a required violation under `RAD-4`.

Each state has a 60-second execution budget.
