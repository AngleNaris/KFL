# KFL project spec template

Keep one compact spec in `kfl-spec.md` or the existing module plan.

```markdown
# KFL spec — <product/module>

## Context

- Mode / stage: Build | Change | Review / <current stage>
- Scope: <affected pages, components and roles>
- Visual path: Inherit | Explore
- Authorization: <current request and relevant existing approvals>

| Topic | Established facts / source / meaningful assumptions |
| --- | --- |
| Task and primary action | |
| Supported platforms, inputs and window range | |
| Real content/data; sample-data authorization if applicable | |
| Brand, themes and geometry | |
| Existing system, actual UI references and sibling pages | |
| Icon family, language and text direction | |
| Scope and choices to preserve | |
| Density, if in scope | Page type, declared regions and units, key tasks, paired baseline |

Consequential open questions: <only questions that block dependent work; otherwise none>

## Design contract

- Visual intent and priorities: <explicit user requirements, project identity and desired composition>
- Baseline: <actual UI/screenshots, component contracts or approved Explore reference; revision and scope>
- Visual path: <what is inherited, or what direction is being explored; asset-only work separately>
- Task and content: <truthful inventory, hierarchy, and `CON-6` restrained, concise professional domain copy without engineering jargon, irrelevant internal details or flippant colloquialisms; keep navigation/option names visible where needed>
- Layout: <owners, shared edges, density, supported windows, intentional whitespace, and `ALN-22` equal-width dedicated action rows with stable expanded positions>
- Type and tokens: <reuse existing scale, palette, spacing, geometry, focus, scrollbar and motion contracts>
- Components & action tiering: <semantic roles, shared owners, and `MIN-7` Tier 1 (1–2/max 3 persistent core) / Tier 2 (state or 0px-shift hover/focus reveal) / Tier 3 (`⋯` overflow/context menu/drawer) action classification; compact icon actions, icon+text main/business actions, visible navigation/option labels>
- States and behavior: <real loading/empty/error/disabled/selected states and relevant interaction paths>
- Adopted requirements: <explicit accessibility/numerical requirements and their scope, if any>
- Preserved choices: <approved choices and reasons that later slices/resumes must carry forward>

## Slices

| Slice | Authorized change / shared owner | Affected rule IDs and checks |
| --- | --- | --- |
| | | |

## Rule checklist

Review the full rule set for a new design. For a scoped change, list affected rules and relevant inherited contracts. Requirement level and verification status are separate.

| Rule ID | Scope | Level and source | Slice | Status | Disposition | Evidence / rationale |
| --- | --- | --- | --- | --- | --- | --- |
| GOV-1 | affected work | required: user/project precedence | | todo | action needed | |
| MIN-7 | every toolbar/header/card/row action set | required: 3-tier action frequency (no flat button walls) | | todo | action needed | |
| CON-6 | all user-facing copy, labels, states & surfaces | required: restrained professional domain language, no irrelevant engineering details, jargon or flippant colloquialisms | | todo | action needed | |
| ALN-22 | dedicated rows with multiple non-square, non-icon-only buttons | required: equal full-row widths, stable horizontal tracks on expand/collapse | | not tested | action needed | |
| VER-1 / VER-1a | every affected component & triggerable state | required: real interaction + pixel screenshot inspection | | not tested | action needed | |
| ALN-21 / VER-1b | added/modified compact micro-controls | required: micro-geometry probe + 3× close-up contact sheet (`<= 1.5px` optical tol) | | not tested | action needed | |
| MIN-5 | affected controls/navigation | default: contextual icon/text choice | | todo | action needed | |
| COL-3 | affected palette pairs | advisory, unless explicitly adopted | | not tested | diagnostic only | |
| DEN-1–7 | opted-in states | Numeric advisory, DEN-6 review, DEN-4/5 conditional requirements | | not tested | | |

Levels: required | default | advisory
Statuses: todo | pass | fail | not tested | N/A
Dispositions: conforms | action needed | intentional choice | diagnostic only | out of scope

## Decision log

| Date | Decision and rationale | Authority / source | Scope and affected checks |
| --- | --- | --- | --- |
| | | | |

## Verification

- Full-component screenshot matrix inspected (`VER-1`, `VER-1a`): <every affected component, sub-view, overlay, rich-media preview, viewport, theme and pixel-check result>
- 3× micro-control close-up contact sheet inspected (`ALN-21`, `VER-1b`): <added/modified sliders, switches, radios, checkboxes, icon/symbol buttons, rotated indicators, or N/A if no micro-controls changed>
- Full-component real interactions exercised (`VER-1`, `VER-1a`): <real click, element drag, cursor-anchored wheel zoom, search/filter/pagination, hover preview/reveal, keyboard/Esc focus restore>
- Required failures or missing evidence: <details, or none>
- Advisory findings and intentional choices: <measurement, visual/task effect and disposition>
- Remaining limitations: <what is not tested and why>
```

## How to use the record

- **Required** includes explicit user/project requirements and KFL's factual, functional and evidence requirements. Do not silently downgrade these to obtain a pass.
- **Default** is an operative design preference. Follow it, or record a scoped choice grounded in the user, approved system, visual quality or task comprehension. Preserve that choice across resumes unless its basis changes.
- **Advisory** is a diagnostic or optional enhancement. A measured failure may remain `fail` with `intentional choice` or `diagnostic only`; do not change the measurement to `pass` because the design is accepted.
- `N/A` needs a scope reason. Missing evidence is `not tested`, not `N/A` and not `pass`.
- Do not invent facts or state to complete a checklist. Ask only when missing information consequentially affects the dependent work.
- Inspect actual UI/screenshots and relevant interactions. Generated images and tool exit codes cannot establish runtime visual or functional completion.
- Update affected decisions and checks when new evidence arrives; do not reopen unrelated approved choices or request duplicate permission.
