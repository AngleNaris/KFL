---
name: kasidia-frontend-law
version: "2.2.0"
description: "Aesthetics-first, spec-driven frontend design: inherit established visual systems, clarify consequential unknowns, enforce restrained professional domain copy without engineering jargon or flippant colloquialisms (CON-6) and action-frequency tiering (no flat button walls), implement in scoped slices, and verify every component with real interaction and pixel-level screenshot inspection. Covers Swiss grid relationships, shared component contracts, reversible motion, concise content, contextual icon/text choices, semantic tokens and restrained interaction cues. Use when designing, implementing, refactoring or reviewing user-facing websites, applications, dashboards, admin panels, components and responsive layouts. Do not use for backend-only or non-visual work."
---

# Kasidia Frontend Law

### 收尾回执

按 [spec.json](spec.json) 从包外新建 RUN，INPUT 含 `goal`（用户原话）、`mode`、`artifact` 与按需 `files`（以 INPUT 所在目录为基准）。依次用 `node scripts/run.mjs start RUN INPUT.json`、`step RUN inspect`、`step RUN validate`。正式交付用 `mode: "audit"`，`artifact` 为真实交互清单（见工具参考），并在 `files` 中列出关联的实现、设计稿或项目证据。仅设计稿用 `mode: "design"`，不得冒称实测。 **每次收尾（含受阻）**都执行 `finish RUN`，读取实物，按 [回执约定](callback.md) 执行 `reply RUN RECEIPT.json`。只有当前版本 `complete` 才可报告范围内完成。

KFL develops a coherent visual result through a scoped spec and real UI evidence. The rules have stable IDs and requirement levels in [references/rules.md](references/rules.md). The project spec, written from [the template](references/spec-template.md), records the visual baseline, decisions, affected rules and verification state; it is the working memory across slices and resumes.

## Governing order

Apply GOV-1 through GOV-4 before individual rules:

1. Follow the current explicit user requirements within their scope, then the approved project direction and established design system.
2. Within those requirements, prioritize **visual quality and identity → ordinary comprehension and task efficiency → consistency and implementation quality → accessibility enhancements and numerical diagnostics**. A user-adopted accessibility or numerical requirement is a requirement, not an advisory check.
3. Content truth, data integrity and working behavior remain required. Aesthetic priority does not authorize invented facts, fake success or broken controls.
4. Distinguish **required**, **default** and **advisory** rules from their measured status. Defaults guide decisions unless a scoped design reason justifies another choice. A diagnostic alone does not require a visual change, and an intentional choice must never be reported as a passed measurement.

## Three standing orders

1. **Clarify consequential uncertainty.** Ask when an unresolved fact would materially change the task, scope, content truth, supported platform or visual direction. Use the request, code and prior decisions first. Resolve routine, reversible design details using the established system and design judgment; record meaningful assumptions.
2. **Read the current contract.** At each stage and slice, consult the spec and the relevant rule text. Carry approved choices forward rather than reopening them as exceptions on every turn.
3. **Report evidence honestly.** A check is *pass* only with suitable evidence. Without evidence it is *not tested*. A generated design image is not evidence that the implementation works.

## Choose the mode and visual path

| Mode | When | Stages |
| --- | --- | --- |
| Build | new UI, including new pages within an existing system, or a redesign | 0 → 6 |
| Change | edit or repair existing UI | 0 → 6, scoped to affected roles; reuse existing decisions and authorization |
| Review | judge existing UI without editing | 0, 1 (only consequential facts needed to judge), 5, 6; change files only when asked |

- **Inherit:** an established design system, approved UI or sibling pages already define the direction. Reuse their tokens, components, density, icon/text roles and interaction language. Inspect actual UI screenshots as the baseline. A new page within that system does not require a new design image.
- **Explore:** the work establishes or deliberately changes the visual direction. Choose the appropriate method within the current workflow and authorization: actual exploration images, a scoped prototype or a clear visual specification. Use image generation when that method is selected or the user explicitly requests it; Explore does not always require it. Generating one illustration, photograph or other asset is an asset task; it does not reopen the whole UI design.

## Stage 0: Load

- Read this file and [rules.md](references/rules.md) in full.
- Find the project spec: `kfl-spec.md` at the project root or in the existing module plan. Read its current checklist and decision log before continuing.
- Inspect the request, existing tokens, layout owners, components, icon family, sibling pages, fonts, themes, real content and state/data sources. Identify the Inherit or Explore path and the actual visual references available.

**Gate:** the scope and available sources are identified; consequential missing facts are visible. Missing optional assets or diagnostics do not block independent authorized work.

## Stage 1: Clarify

Use this inventory to find consequential gaps, not as a compulsory questionnaire:

1. **Task:** who uses the screen, for what, and its primary action.
2. **Platform:** supported devices, inputs and window range; whether mobile is in scope (VER-2).
3. **Content:** real content/data and any authorization for clearly labeled sample data (CON-1, CON-2).
4. **Brand:** existing name, logo, colors, fonts and other supplied assets (MIN-2, CON-1).
5. **Direction:** the established system or approved baseline; supported themes; Inherit or Explore.
6. **Geometry:** the existing or intended shape language, including square or rounded families (RAD).
7. **Icons:** the established family and the semantic roles of compact actions, main actions and navigation (MIN-5).
8. **Language:** UI languages and text direction (TYP, MIN-2).
9. **Scope:** the pages and components that may change and the choices to preserve.
10. **Authorization:** the current request and existing approvals; the governing workflow if one exists.

Reuse facts and decisions already present. Ask remaining consequential questions together with recommendations, then wait only for work that depends on those answers. Choose routine details within the contract without another permission request.

**Gate:** consequential unknowns are resolved; other assumptions and inapplicable items are recorded honestly.

## Stage 2: Spec

Write or update the spec from [the template](references/spec-template.md). Start with **visual intent and the user task**, then real content, hierarchy and reading order, layout, component contracts, styling and motion. Do not fill a screen merely because components are available.

- Record the visual baseline and Inherit/Explore path, task and primary action, content inventory and **user-aligned copy** (`CON-6`: no irrelevant engineering details, jargon or flippant slang; use restrained, concise professional domain language), **action-frequency tiering** (`MIN-7`: Tier 1 persistent 1–2 / max 3 primary actions, Tier 2 contextual / `:hover`+`:focus-within` 0px-shift reveal, Tier 3 overflow `⋯` / context menu / drawer / command palette), hierarchy/type, layout scopes (equal-width dedicated rows and stable expanded positions, `ALN-22`), supported windows, tokens, reuse map, icon/text choices, states and motion.
- For a new design, review the full rule set. For a scoped Change, list affected rule IDs and relevant inherited contracts; do not turn unrelated surfaces into a redesign.
- Separate each check's requirement level, status and disposition. Record justified design choices and their scope so later reviews preserve them.
- For a density change, declare the scene, real content units and key tasks in the spec.
- Keep truthful content and functional behavior required. Treat numerical style, contrast and target-size diagnostics as advisory unless the user or approved project requirements explicitly adopts them.

Use existing authorization. Confirm a new consequential direction or unresolved requirement when necessary; do not ask again for a decision already made or for routine work authorized by the current request.

**Gate:** the scoped contract and visual baseline are sufficient for the authorized work, with no unresolved consequential dependency. Inherit work does not require new image generation or another image approval.

## Stage 3: Plan slices

Split the affected work into useful slices: shared foundations when they need changing, page frame, shared components, pages and states. Attach affected rule IDs and checks to each slice. Reuse established foundations instead of creating new tokens or a new component layer for every change.

**Gate:** the affected requirements and design checks have an owner and a verification plan.

## Stage 4: Build, one slice at a time

For each slice:

1. Read its current contract, relevant rule text and preserved decisions.
2. Implement the authorized change at the correct shared owner; inspect affected consumers.
3. Inspect the actual rendered UI and exercise real interactions across **every affected component and triggerable state** (`VER-1`, `VER-1a`). When a slice adds or modifies compact micro-controls, inspect their **3× zoomed close-up contact sheet** (`VER-1b`, `ALN-21`) in addition to full-page screenshots so 1–3px drift or clipped corners are not masked by viewport downscaling. Record evidence and anything not tested; never declare completion from builds, unit tests, DOM presence, or a homepage-only screenshot.
4. Fix required failures and actual visual or task defects. Evaluate advisory measurements in context rather than flattening the design to satisfy a number. Apply [Stop and ask](#stop-and-ask) only to consequential dependencies.

**Gate:** the slice's current state and disposition are recorded before dependent work relies on it. An unresolved diagnostic alone does not stop unrelated work.

## Stage 5: Verify

For an opted-in [density review](references/density.md), keep the three axes separate, verify key tasks against the same frame and disposition the review findings. Never infer acceptance from a numerical reading or an unmeasured surface.

Use [design-review.md](references/design-review.md) to compare the actual UI with the applicable baseline, supported windows and real content/states. Check the recurring anti-patterns as scoped in MIN, CON, STA, ALN and INT: unsolicited filler copy, irrelevant engineering telemetry, engineering jargon or glib copy such as 「成品带走」 (`CON-6`), unequal-width dedicated action rows or lateral jumps on expand (`ALN-22`), irrelevant status dots, numbering unordered headings, flat equal-weight button walls or un-tiered low-frequency admin actions (`MIN-7`), repeated persistent identical card/row buttons, overuse of plain-text action buttons or indiscriminate icon-only controls (visible navigation labels are not action-button clutter), residual gaps and newly injected accent stripes or decorative underlines.

Keep **full-component real interaction and pixel-level screenshot inspection** (`VER-1`, `VER-1a`) mandatory for completion of changed UI: every component, sub-view, heavy interactive surface (canvas/scroll/reader), overlay/modal/drawer/menu, empty/loading/error/hover/focus/disabled state, and rich-media preview state in scope must be actually operated and visually inspected pixel by pixel. Use full-page screenshots for macro layout and **3× micro-control contact sheets** (`VER-1b`, `ALN-21`) for newly added or modified compact controls (sliders, switches, radios, checkboxes, single-icon/symbol buttons, rotated micro-indicators) so 1–3px alignment drift or `overflow: hidden/clip` shaving cannot slip past 1440×900 downscaling. Any untested component keeps `FLOW`/`VIS` unverified and blocks completion. Use the optional [tools](references/tools.md) only for what they measure; their results and exit codes are bounded diagnostics, not universal design acceptance. A missing browser or screenshot leaves the relevant checks unverified; report that limitation and continue independent authorized work without claiming visual completion.

**Gate:** required checks have evidence, and defaults/advisories have honest dispositions. A justified choice may retain a failing advisory measurement; do not relabel that measurement as a pass.

Run the [state manifest audit](references/tools.md#interaction-audit) (Report v2) for affected components, using `scopeSelector` for localized slices, explicit `kind` (`initial` vs `interaction`), `--micro-crops` / `microCrops` when compact micro-controls changed, and documented `exemptions` when carrying forward approved exceptions. Inspect the captured pixels (full-page and 3× contact sheets) alongside assertions, `violations` vs non-blocking `advisories`, and `coverage.uncoveredSurfaces` — never treat an uncovered surface (canvas, closed shadow root, cross-origin iframe, or native host bridge) as a full pass.

## Stage 6: Report

Lead with what changed and why. State the baseline used, actual widths/states/interactions checked, and material limitations. Distinguish required failures or unverified checks from advisory findings and preserved design choices. For a defect, give the rule ID, observable evidence and the smallest shared fix. Do not claim verification that did not occur.

## Stop and ask

Pause only the dependent work when:

- A consequential requirement, content fact, supported platform or visual direction remains unresolved after checking available sources.
- Required behavior or content truth cannot be established without the user's decision.
- The proposed change would exceed the authorized scope or replace an approved direction that the current request does not reopen.
- A required deliverable or verification dependency is unavailable and completing it needs a user decision.

Resolve a conflict between a KFL default and an explicit user choice through GOV-1; do not request the same permission again. A missing optional icon, an advisory contrast result or an unavailable image-generation tool on the Inherit path is not an automatic stop. Continue independent authorized work.

## Resume

Read the spec, baseline and decision log. Continue from the recorded state, carrying forward justified choices and existing authorization. Reopen a decision only when a new requirement or concrete evidence changes its basis, and only within the affected scope.
