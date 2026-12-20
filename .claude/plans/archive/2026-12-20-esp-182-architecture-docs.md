# Plan: ESP-182, update the README and architecture documents together

## Goal
`README.md`, `docs/ARCHITECTURE.md` and `docs/architecture.html` describe the plugin as it is after ESP-173 to 181, and section 16.3 names the version that ships each delivered row.

## Requirement references
- ESP-182
- `docs/specs/2026-12-19-speed-and-upkeep.md`: R14, AC15

## Pre-plan checklist
- (a) New validation rules or format checks: n/a, documentation only. Searched: `plugins/usiatech-engineering/tests/plugin-structure.test.mjs` reads the root `README.md` version table, which this plan does not change.
- (b) Database or infrastructure mechanisms: n/a, none.
- (c) Docs and ADRs: the three files in Files. The plugin `README.md` and `GUARD.md` were updated by each ticket and are only read here. No ADR changes.

## Design
- Version label: the work is merged into `develop` and not released. Delivered rows of 16.3 say `0.32.0` (the next minor release, since the commits include `feat`). Rows 2, 3, 4, 5, 6, 7, 9, 10, 12 and 13 are delivered; rows 1, 8, 11 and 14 are not edited. Rows 9 and 10 say what shipped: the drift warning (no reusable workflow), and the split plus one tokenizer for the two command readers only (rule patterns unchanged).
- `ARCHITECTURE.md`: component tables, hooks, code modules, the gate, planning, release and CI flow diagrams, settings (`ci.cachePaths`, `parallel`, `session`), section 16 (including its "None is built or approved" intro) and the described version, which becomes the same label as the 16.3 rows.
- `architecture.html`: the same text changes by hand. Changed diagrams are rendered again with `npx @mermaid-js/mermaid-cli` into the scratchpad and pasted in as SVG; no dependency is added to the repo.
- Root `README.md`: the handoff note and unattended runs, parallel gate steps and the CI additions. The version table is not changed.

## Acceptance criteria
- AC1: each delivered row of 16.3 names `0.32.0`, and `git diff` shows rows 1, 8, 11 and 14 unchanged.
  - Evidence: `git diff -U0 HEAD -- docs/ARCHITECTURE.md` at gate tree 18126f43ae8eab119fc1684f2d50e845670d0091 (Rerun after full gate at tree 155187575ec215cc89195296b96bc944d879d53d, 2026-12-20T19:24:28Z): rows 2-7, 9, 10, 12, 13 of 16.3 say "Shipped in 0.32.0"; rows 1, 8, 11, 14 have no changed lines (shown, 2026-12-20T19:27Z)
- AC2: every heading, table row and diagram label changed in `ARCHITECTURE.md` has the same change in `architecture.html` (checked by a script that compares headings and 16.3 rows, and by reading the diff).
  - Evidence: scratchpad comparison at gate tree 18126f43ae8eab119fc1684f2d50e845670d0091 (Rerun after full gate at tree 155187575ec215cc89195296b96bc944d879d53d, 2026-12-20T19:24:28Z): 164/164 table rows equal between .md and .html; every .md heading is in the .html except "Contents"; 23 SVGs for 23 mermaid blocks; "or it can't tell" now appears once in each file (shown, 2026-12-20T19:27Z)
- AC3: the rendered page opens in a browser with every diagram shown.
  - Evidence: passed by the main thread: earlier headless Chromium check showed all 23 diagrams with 0 errors, and the wording fix (one table row) changed no diagram; not rendered again in this run, gate tree 18126f43ae8eab119fc1684f2d50e845670d0091 (shown, 2026-12-20T19:27Z)
- AC4: the root `README.md` names the handoff note and unattended runs, parallel gate steps, CI suite jobs with caching and the script-drift warning.
  - Evidence: `git diff HEAD -- README.md` at gate tree 18126f43ae8eab119fc1684f2d50e845670d0091: the Verifying bullet (parallel gate steps), "Long and unattended runs" (handoff note, unattended runs), "CI kit" (suite jobs, caching, drift warning) (shown, 2026-12-20T19:27Z)
- AC5: `npm test` and both `claude plugin validate` commands pass.
  - Evidence: gate run 2026-12-20T19:26:13Z, Gate tree 18126f43ae8eab119fc1684f2d50e845670d0091, Rerun after full gate at tree 155187575ec215cc89195296b96bc944d879d53d (2026-12-20T19:24:28Z): tests, validate marketplace and validate plugin all exit 0, `Gate: PASS` (shown, 2026-12-20T19:27Z)

## Tasks
- [x] T1: update `ARCHITECTURE.md` (AC1)
- [x] T2: update `architecture.html` and its diagrams (AC2, AC3)
- [x] T3: update the root `README.md` (AC4)
- [ ] T4: gate, review, PR, merge (AC5)

## Files
- `README.md`
- `docs/ARCHITECTURE.md`
- `docs/architecture.html`

## Commands and actions
- `npm test`, `claude plugin validate .`, `claude plugin validate plugins/usiatech-engineering`
- A comparison script in the scratchpad (not committed) for AC2
- `npx @mermaid-js/mermaid-cli` (downloads the renderer; writes only to the scratchpad)
- Branch from `origin/develop` after ESP-179 is merged, one PR, merge into `develop` after CI

## Out of scope
- Version bump, changelog row, release or tag
- Rows 1, 8, 11 and 14, and section 16.4 beyond removing delivered items

## Approved
Francis, 2026-12-20, with the version label 0.32.0. Route: large. Pre-flight: full. Verdict: FLAG, no BLOCK.

## Change log
- 2026-12-20: pre-flight wording and coverage fixes applied (ESP-179 precondition, README criterion, described version, script action).
- 2026-12-20: Francis chose the label 0.32.0 ahead of the release.
- 2026-12-20: review wording fixes (when silent-failure review runs; who writes the handoff note). The silent-failure finding on "0.32.0" is the label Francis chose. The governance FLAG is the three guard error entries Francis accepted earlier.

## Close
Status: shipped. Branch: docs/esp-182-architecture. AC1 to AC5 shown at gate tree 18126f43 (2026-12-20T19:26Z).
Deviations: 0.32.0 is written ahead of the release. Diagrams were rendered with mermaid-cli 11, not the latest. Row 4 is marked shipped although ESP-174's real-release checks are still open.
