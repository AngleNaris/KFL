# Evidence-led design review

Use this within G2 visual baseline/change confirmation and implementation verification. It adds no approval stage, scanner, task identifier or ledger. Record findings in the existing design/evidence section and apply GOV-1 through GOV-4 first.

1. **Judge before reporting.** Inspect the actual UI/image, relevant source and approved intent. Record the rule ID, scope, requirement level, observed status, evidence, visual/task effect and disposition. Separate a confirmed defect, an intentional choice, an advisory diagnostic and a false positive. A pattern name or numerical threshold alone is not evidence of a design defect. Filter false positives before raising a consequential unresolved choice.
2. **Fix the shared cause.** Group confirmed defects by the responsible token, component, layout owner or content rule. Make the smallest common correction and identify affected consumers. Do not redesign unrelated surfaces or hide a cause with isolated overrides.
3. **Preserve approved choices.** Carry forward the established palette, gradients, corners, density, type and interaction patterns with their scope. A current user instruction can reopen an affected choice; a generic KFL default cannot. Distinguish an approved inherited pattern from newly injected decoration. Do not justify new filler copy, green dots, numbering or accent bars merely by calling them aesthetic.
4. **Review the result.** On Inherit, inspect actual product/sibling screenshots and component contracts. On Explore, inspect the selected visual references and supplementary contract; inspect generated pixels if images were used. After implementation, compare the running result under relevant fixtures/windows and inspect affected consumers. Keep visual evidence separate from keyboard, task-flow and persistence evidence. A tool result cannot establish visual quality or working behavior.

## Mandatory implementation review (Required blocking gate)

Changed UI **cannot** be marked visually or functionally verified without **both real hands-on interaction and pixel-level screenshot inspection across every affected component and triggerable state** (`VER-1`, `VER-1a`), even for small repairs or Inherit work. Do not stop at the landing screen, DOM existence queries, unit/smoke test passes, builds, DOM geometry numbers, generated mockups, or uninspected screenshot paths.

Verify every item in scope:
- **All surfaces & states:** main view, all sub-views/mode switches, heavy interactive surfaces (canvas/scroll/reader/timeline), every modal/drawer/dropdown/popover/context menu, empty/loading/error/hover/focus/disabled states, and rich-media preview states (video/audio/animated cards).
- **Real interaction per component:** real clicks, element-body drags, cursor-anchored wheel zoom, search/filter/pagination, hover-revealed media previews and Tier 2 actions, and keyboard Tab/shortcuts/`Esc` close with focus restoration.
- **Pixel-level visual check per component:** inspect actual screenshots at supported minimum, standard, and wide desktop viewports (and supported themes) for content fill (no unintended blank margins), alignment, clipping, contrast/readability, zero overflow, zero outline/ring frames, **action-frequency tiering (`MIN-7`)**, and zero persistent repeated-button noise.
- **Change-driven 3× micro-control close-up inspection (`VER-1b`, `ALN-21`):** use full-page screenshots for macro layout, and inspect **3× zoomed close-up contact sheets** (`+24px` padding via `audit.mjs --micro-crops` / `microCrops`) for every micro-control added or modified in the current slice (sliders, switches, radios, checkboxes, single-icon/symbol buttons, rotated micro-indicators) so 1–3px drift or `overflow: hidden/clip` tip shaving is never masked by viewport downscaling. Preserve `<= 1.5px` optical nudges and deliberate stylistic tilts on non-micro surfaces (such as tilted scrapbook cards).
- **Action-frequency rejection rule (`MIN-7`):** before signing off, classify every action in each region into Tier 1 (1–2, max 3 persistent core actions with clear visual hierarchy), Tier 2 (state-triggered or `:hover`/`:focus-within` 0px-shift reveal with coarse-pointer fallback), and Tier 3 (`⋯` overflow / context menu / drawer / command palette for low-frequency, config, admin, or destructive actions). Any region laying out a flat equal-weight button wall, placing low-frequency admin actions inline with primary buttons, or rendering persistent identical buttons across repeated cards/rows **fails review and must be re-tiered**.

Recheck affected observations after fixes. Any component without real interaction or inspected pixels keeps `FLOW`/`VIS` unverified and blocks UI completion. An unavailable browser or inaccessible screenshot leaves evidence unverified; continue independent authorized work and state the limitation honestly.

Choose windows and inputs from the supported product contract. Do not add unrelated mobile or enlargement requirements to a desktop GUI; preserve requirements explicitly adopted by the user. Inspect the approved focus/state language. For new controls prefer restrained, palette-compatible non-outline focus; preserve an approved inherited alternative. There is no mandatory focused/resting ratio, main-ink resting color, selected-state background fill or universal underline width.

Review the recurring anti-patterns in context: unsupported or duplicate copy; irrelevant status dots; numbers on unordered headings; overuse of plain-text action buttons or loss of recognizable names through icon-only controls; residual layout gaps; and newly injected accent stripes/decorative underlines. Text navigation labels, deliberate whitespace, real statuses and meaningful numbering do not become defects merely by resembling those patterns.

Record environment, states, evidence and dispositions in the existing ledger. A failed advisory measurement can coexist with an accepted design choice; do not hide the measurement, and do not escalate it into a required redesign unless an adopted requirement or concrete visual/task problem supports that change.

## Example review cases

| Observation | Disposition and next step |
| --- | --- |
| Approved rounded gradient hero remains readable and matches the requested direction | Intentional choice; retain its baseline and scope. |
| Shared muted text is difficult to read on two actual pages | Confirmed reading problem; adjust the affected shared role and inspect both pages, preserving the rest of the hierarchy. |
| A palette pair falls below an advisory ratio, but actual content remains recognizable and the subdued role is intentional | Retain the failing measurement as an advisory finding and document the choice; do not recolor every text role. |
| A large sidebar uses unrelated icons without visible destination names | Confirmed scanning problem; restore visible names. Icons are optional alongside those names. |
| A main business action becomes a generic text-only button during a redesign | Review its role under MIN-5; prefer a clear label with an established meaningful icon, while respecting the approved system. |
| A green dot has no source or useful status meaning | Remove the invented indicator; a real relevant status would need its own source. |
| Removing a subtitle leaves an empty grid row above the main content | Repair the residual layout gap; preserve intentional separation between meaningful groups. |
| An approved tab system already uses an underline, while a new unrelated card receives a decorative side stripe | Preserve the inherited tab pattern; remove the newly injected stripe unless its scope has an explicit basis. |
| Source contains an unused decorative class | False positive for the rendered page; do not claim a visible defect without evidence. |
| A toolbar lines up 6+ equal-weight buttons mixing core actions with Rename, Export, Reset, and Delete | **Required failure (`MIN-7`)**; reject and re-tier: keep only 1–2 (max 3) core actions persistent with clear hierarchy, fold low-frequency/admin/destructive actions into `⋯` overflow, context menu, or drawer. |
| Every asset card in a grid permanently displays identical Edit/Tag/Delete buttons | **Required failure (`MIN-7`)**; reveal Tier 2 item actions on `:hover`/`:focus-within` with `0px` layout shift (plus coarse-pointer fallback) or via context menu/selection batch bar. |
| Only the homepage screenshot and unit/smoke tests were checked while canvas drag/zoom, modal/context menus, and video hover previews were not exercised | **Required failure (`VER-1`, `VER-1a`)**; mark `FLOW`/`VIS` unverified and block UI completion until every affected component and state passes real interaction + pixel inspection. |
| A slider thumb drifts 3px off-track (`rotate` + `transform: translate*`), a compact `-` button is pushed 7px down by global padding, or a rotated tag tip is shaved 1.5px flat by `overflow: hidden` | **Required failure (`ALN-21`, `VER-1b`)**; fix the shared transform order / padding specificity / clipping padding, then verify on a 3× micro-control contact sheet. |
| Scrapbook sticker cards deliberately use `-2.5° ~ +2.5°` tilt without clipping, or a play icon uses a `1px` optical nudge | **Intentional choice**; zero false positive — preserve the approved visual direction without straightening or overriding it. |
| The image looks correct but saving does not persist | Required behavior/data failure; visual approval does not close it. |

These are hypothetical review examples, not scan output or executed acceptance results. Source context and license declaration are in [THIRD_PARTY.md](../THIRD_PARTY.md).
