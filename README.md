# Kasidia Frontend Law

> Release version: `2.1.1`

KFL is an aesthetics-first frontend design skill. It uses a scoped spec, shared contracts and inspection of the actual UI to produce a coherent visual result while avoiding recurring AI-generated clutter.

## Priority and scope

Follow the current explicit user requirements, then the project's approved direction and established design system. Within that scope, prioritize visual quality and identity, ordinary comprehension and task efficiency, consistency and implementation quality, then accessibility enhancements and numerical diagnostics. User-adopted accessibility or numerical requirements remain requirements. Content truth, data integrity and working controls are always required.

KFL distinguishes **required**, **default** and **advisory** rules from verification status. A default guides the design unless a scoped reason supports another choice. Numerical contrast, typography, radius and target-size heuristics do not override an approved design merely by producing a failing diagnostic. Preserve the actual measurement and document the design choice.

## The four laws

| Law | Purpose |
| --- | --- |
| Swiss Grid, Scoped Alignment | Align related content through shared layout owners. Keep intentional whitespace; remove accidental residual gaps. |
| Shared Component Contracts | Reuse components by semantic responsibility, with consistent dimensions and behavior across their consumers. |
| Reversible Motion | Give reversible opening and closing transitions coherent return paths. Meaningful task progression need not run backward. |
| Minimal, Weighted, Recognizable | Remove unsolicited filler and preserve hierarchy. Use icons for familiar compact actions, icon plus text for business/main actions, and visible labels for navigation, tabs and option values. Navigation does not require an icon. |

## Recurring anti-patterns to prevent

- Redundant or decorative copy with no basis in the user's content or the established product.
- Letting a dedicated row of multiple non-square action buttons bunch up, vary by label length, or jump horizontally on expand/collapse (`ALN-22`).
- Exposing internal pipeline states, technical metric/log noise, or software-engineering jargon to end users, or replacing engineering jargon with flippant labels such as 「成品带走」. Use concise, restrained professional domain language (`CON-6`).
- Invented or irrelevant green status dots and other “live” decoration.
- Numbered headings for unordered peer sections.
- Overusing plain-text action buttons, replacing needed action/navigation labels with icons, or adding icons to every label. Visible text navigation is not action-button clutter.
- Residual gaps left by removed content or broken layout, while preserving deliberate spacing and breathing room.
- Flat rows of equal-weight buttons or low-frequency admin/destructive actions placed side-by-side with primary actions, or identical action buttons permanently repeated on every card/row (`MIN-7`).
- Claiming UI verification from builds, unit tests, DOM presence, or a single homepage screenshot instead of real interaction + pixel inspection of every component and state in scope (`VER-1`, `VER-1a`), or letting viewport downscaling hide 1–3px micro-control alignment drift and `overflow: hidden/clip` shaving instead of inspecting 3× close-up contact sheets (`ALN-21`, `VER-1b`).

These guards preserve the user's taste. They are scoped to the change and do not authorize rewriting every existing pattern.

## Workflow

1. Load the request, existing system, content sources and prior decisions.
2. Choose **Inherit** for work within an established system, using actual UI/screenshots as the baseline; choose **Explore** when establishing or changing the visual direction.
3. Clarify consequential gaps. Resolve routine design details within the contract without repeated permission requests.
4. Record the scoped design contract, affected rule IDs, requirement levels and preserved choices.
5. Implement in useful slices at shared layout and component owners.
6. Inspect actual screenshots and relevant interactions; report verified results and limitations honestly.

Image generation is for exploring a new visual direction or an explicit user request. A new page within an existing system does not require it. Generating a needed visual asset is distinct from regenerating the UI.

## Files

| File | Role |
| --- | --- |
| [SKILL.md](SKILL.md) | Modes, priority, stages and decision gates |
| [references/rules.md](references/rules.md) | Stable rule IDs, scope and requirement levels |
| [references/spec-template.md](references/spec-template.md) | Compact design contract and verification record |
| [references/design-review.md](references/design-review.md) | Evidence-based visual and interaction review |
| [references/workflow.md](references/workflow.md) | Workflow handoff |
| [references/tools.md](references/tools.md) | Optional generators, diagnostics and reference kit |
| [tools/](tools/) | Local helpers with bounded measurement contracts |
| [examples/](examples/) | Reference specimens; adapt them to the product |
| [THIRD_PARTY.md](THIRD_PARTY.md) | Third-party notices |

## Optional tools

The tools help inspect declared layout and component contracts. They do not choose a visual direction or replace actual screenshot and interaction review. A diagnostic's exit code is not universal acceptance of the UI; see [the tool reference](references/tools.md) for measured and unmeasured properties.

## License

MIT, as declared by this repository. See [source declarations and verification boundaries](THIRD_PARTY.md).

## Local package verification

On Windows x64 with Node.js 22+ and PowerShell 7, build from a clean commit:

```powershell
pwsh -NoProfile -File scripts/pack-skill.ps1 -Output "$env:TEMP/manager-skill.zip" -VerifyReproducible
```

This is a local build only. It does not publish or sign anything. The packer stages the tracked skill payload plus its declared runtime dependencies, uses sorted ZIP entries and fixed timestamps, then verifies the extracted archive and exercises the skill tool from an isolated work directory. The archive-root manifest covers every payload file, including the installed manifest. The installed manifest excludes only its own entry.

Run `node scripts/verify-package.mjs <unzipped-root>` for the full archive or `node scripts/verify-package.mjs <skill-root> --installed` for an installed skill without host markers. The manifest binds size and SHA-256 to the source commit and version. An unchanged version in this local build does not designate a release or change published versions.
