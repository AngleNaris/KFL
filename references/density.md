# Information density · optional state evidence

Density is not a quality scale. Apply [DEN-1–7](rules.md#information-density) to affected scenes only. A production editor can be intentionally busy, and an empty workbench can be hard to use. Never combine the axes or use a reading as an acceptance gate.

## Capture and declare

Use an existing [state audit](tools.md#interaction-audit) with a viewport PNG and real state assertions. Set `density` at manifest, component or state level. Lower levels override fields, including individual region lists. Arrays replace inherited arrays. Set `density: false` to opt out of an inherited configuration.

```json
{
  "density": {
    "product": "mix-editor",
    "fixture": "demo-session-v1/en-US",
    "pageType": "workbench",
    "regions": { "content": ["#tracks", "#inspector"], "chrome": ["header"], "overlay": [".drawer"] },
    "contentUnits": ["[data-kfl-unit]"],
    "keyTasks": [{ "name": "Export", "selector": "#export" }],
    "intent": "reduce",
    "baseline": "evidence/previous-audit.json",
    "review": { "deltaScale": 0.25 }
  }
}
```

Declare only tasks that should be available in that reached, pointer-operable viewport. Declare one state per menu, gesture or scroll path that matters, with real actions and assertions. A nine-point hit test is reachability evidence, not proof that activation succeeds or keyboards work. Do not use a content wrapper as a content unit. Omit `intent` for routine observation. Only use `claim: "pass"` or `claim: "improved"` if explicitly asserting one in the audit; KFL never generates those claims. A legitimate variation can use an existing scoped exemption with a reason and disposition.

`--density` opts in without a declaration. For a standalone visual probe, run `node tools/audit.mjs --html page.html --probe density --output-root out`; it writes `out/density.png` with the existing no-overwrite policy. Manifest mode reuses each declared `screenshot`; no screenshot means no pixel reading. `--density-baseline` takes a prior Report v2 JSON under the manifest directory (max 8 MiB, no symlinks). Use the raw audit report or extract the KSL report's `result`. `--density-max-pixels` or `density.maxPixels` may lower the 4,000,000-pixel cap but not raise it. `--density-bezel-contour` or `density.bezelContour: true` enables the AIM bezel assumption.

## Three independent axes

| Axis | What is actually read |
| --- | --- |
| Visual crowding | `contourDensity` (KFL Canny edges/all pixels), `contourCongestion` (crowded contours/all contours), `hotP90` (area-weighted local edge ratio), `uniformShare` and up to three hotspots. Hotspot boxes use normalized image coordinates and list the declared regions at their center. |
| Effective content vs chrome | Exact rectangular unions clipped to the viewport/rectangular clipping ancestors. `unitCoverage` intersects the union of declared visible units with the union of declared content, rather than measuring text quantity, semantic information, or outer container size. `contentToChrome` is unit coverage divided by chrome share, or null when chrome share is zero or units are undeclared. `blockCount` counts distinct declared visible painted blocks. The 16×16 center-sample difference is diagnostic, not a correction. |
| Load and compactness | Grouped visible primary-action candidates from `action-hierarchy`, excluding overflow and explicitly marked `data-kfl-tier="2"`/`"3"`; `repeated` is the count of candidates in list/row contexts. Verify actual task frequency yourself. `independentChoices` counts visible top-level ARIA tabs/menuitems/radios/options and is not a time prediction. `surface` supplies 5×5 pre-scroll target hit samples (90% threshold) and type-floor findings. Read `under24`/`under44` as CSS px; `under48` is null unless `DEN-4b-48` is adopted. `contrastProxy` is P95−P5 Y′, share below Y′=32 and source alpha-composited share; it is not a WCAG contrast measurement. |

Absent content regions and landing pages have a `notApplicable` content axis. Missing units, opaque visible surfaces, and unsupported clipping can yield `partial`. Viewport measurement includes open shadow roots and visible same-origin frames with translated rectangular coordinates. Rectangular overflow and simple inset clips are measured; transformed/nonrectangular bounds are approximate and marked in `limitations`. Canvas interiors, closed shadow roots, inaccessible frames and native surfaces stay in `coverage.uncoveredSurfaces`. Rectangular coverage does not subtract arbitrary paint occlusion or prove content utility. A modal over 40% uses `modal-active`; even a smaller modal gets its own basis.

### Pixel method and provenance

- **KFL preprocessing:** 8-bit PNG color types 0/2/4/6, noninterlaced; bounded inflate, 4 MP IHDR cap before inflate, white compositing for alpha. Integer-box resize (nearest expansion) in sRGB encoding, normalized long edge 720. Unsupported formats, bad PNG data, and oversize frames return `notMeasured` rather than estimated values. Screenshot capture and state execution are outside the pixel evaluation budget.
- **KFL Canny, AIM m4-derived:** BT.601-like grayscale, separable Gaussian σ=2/radius 6 with reflected boundary, L1 Sobel gradient, nonmaximum suppression, and 8-connected hysteresis with desktop thresholds 28.05/68.85. The outer one-pixel ring is not evaluated. This is **not** a bit-for-bit PIL/OpenCV AIM m4 result. AIM's mobile mode uses 50/50 and is not selected by viewport width. [AIM m4 source](https://github.com/aalto-ui/aim/blob/aim2/backend/aim/metrics/m4/m4_contour_density.py)
- **AIM m6 logic:** scan in column-major order, mark a pixel if an unmarked four-neighbor differs strictly by >50 in any RGB channel, then require marked contours in all four 20px directional windows. Zero contours gives zero. Default `bezelContour: false` clips queries to real pixels. With `true`, a window extending beyond the image counts as satisfied as in AIM. That mode matches the m6 kernel, still on KFL-preprocessed RGB. Mode is versioned and cannot be compared across values. [AIM m6 source](https://github.com/aalto-ui/aim/blob/aim2/backend/aim/metrics/m6/m6_contour_congestion.py)
- **AIM-published reference cuts:** density 0.0296/0.0494 and congestion 0.6033/0.7112, assigned using four-decimal buckets. These are provenance-tagged reference bands, not KFL acceptance or a measured AIM result. The congestion band is omitted as a judgment (null) for bezel-off. Lower values mean less crowding, not a better UI. AIM's m5 contrast, not implemented here, has the opposite direction of its high reference. [AIM metrics registry](https://github.com/aalto-ui/aim/blob/aim2/metrics.json)
- **KFL-work uniformity:** nonoverlapping 24px tiles, weighted by actual area including edge tiles. Uniform means encoded Y′ standard deviation ≤5 **and** Canny edge fraction ≤3% (`uniformBand: "sd<=5&cd<=3%"`). Y′ uses 0.2126R+0.7152G+0.0722B before rounding; fine texture uses the mean local cross-Laplacian magnitude away from Canny edges. These measures are not AIM scores or proof of dead space.

### KFL working ranges

Uncalibrated discussion aids from the local study's scene envelopes. Overruns are advisory only.

| Page type | Content share | Chrome share | Primary candidates per region (max) | Painted blocks |
| --- | --- | --- | --- | --- |
| Editor | 70–95% | ≤15% | 1–5 | 1–4 |
| Workbench | 50–85% | ≤30% | 5–16 | 4–10 |
| Dashboard | 55–85% | ≤25% | 3–10 | 3–9 |
| Landing | not applicable | — | — | — |

## Compare and respond

The capture key matches the declared product, fixture, route, component/state, viewport, theme, geometry, scope, adopted rules, actions/assertions, region/task declarations, CSS scale, source/normalization algorithm and reached scroll signature. Modal/axis basis must also match. Use `fixture` to encode matched data, locale and other relevant inputs. Mismatched or duplicate baselines are directional; no deltas are emitted. The digests identify the evidence PNGs, not necessarily identical pixels. Only compare frozen scenes; evidence does not lock down time-varying application data or animation.

A partial content axis is never comparable, even when both reports have measured pixels. If the corresponding baseline or current capture has `content.basis=partial`, the report puts the reason in `summary.baselineWarnings` and prints a warning to stderr before the advisory rollup. Fix visible regions, content-unit declarations, or incomplete DOM coverage and recapture the baseline. Do not substitute a pixel-only delta for a density comparison.

A same-contract regression can prompt review if any two crowding measures worsen (default ¼ of the AIM middle-band width, also applied to hotspot CD) or cross a reference band in the worse direction. With stable measured DOM units and block count, look for:
- **Padding:** crowding reduced while content area rose ≥5 pp or uniform share rose ≥10 pp.
- **Dimming:** luma range fell ≥25% and dark share rose ≥3 pp.
- **Noise:** fine texture rose ≥2 luma levels and uniform share fell ≥5 pp, or Canny edge ratio rose with uniform share down ≥10 pp.

These are KFL-work hypotheses, not findings of intent. Review the same screenshot, task paths and geometry. A compacted target, adopted type-floor violation, missing promised task or a false pass can require action under DEN-4/5; metrics never do. Required findings use the existing exemption contract. Pending review items mirror into `advisories` and are answered individually at `finish`/`reply`, without raising native exit code. Legacy checks may still fail independently.

Calibrate with 20–30 independent task states per page type, include both useful dense and unusable sparse views, blind-label with two reviewers, split by product family, and report agreement and rank correlation. Until validated across at least two types, keep the ranges and heuristics labeled KFL-work. Change the algorithm version and this note when the metric definition or defaults change.

## Performance

Acceptance target is warm pixel P95 ≤250 ms per frame. It is not a synchronous watchdog. Run `node tools/tests/density-benchmark.mjs 1440 900 40` in the repo for first-frame, P50/P95/max on a real Chromium PNG; repeat at the input cap on the deployment host. Each invocation runs one cold pixel pass then the requested warm samples on the same screenshot. Browser capture is measured separately. CI enforces the input bound, not host-sensitive timing.

Local calibration on 2026-12-10, Windows / Ryzen 5 5600G / Node 24.18.0 / Chromium 151.0.7922.34. Each cell is ms for the `dense-good.html` viewport fixture, 40 warm samples per shape.

| CSS viewport | Capture | First pass | Warm P50 | Warm P95 | Warm max | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1440×900 | 60.08 | 155.59 | 61.18 | 102.10 | 264.14 | Measured |
| 2666×1500 | 141.87 | 306.65 | 120.62 | 223.13 | 479.51 | Measured |
| 2700×1500 | 150.29 | 0.71 | 0.01 | 0.02 | 0.03 | Oversize, no decode |

PNG SHA-256 values in row order: `1d121a66464a9963606b7ed05303401a47001c5d9b13e3c2e86a9220ddf37127`, `b973802b183f66ca934120d80d76550075bf22f5692f814486472e1ea1c3b3f9`, `c10658b6093c37b284b90ec514dc608abd6d2bcdc04a851343bcd87e8c00afcf`. Cold and tail outliers near the cap reinforce CSS-scale capture and per-host remeasurement. These numbers cover the pixel function only, not DOM traversal, browser capture or process startup.
