# Plan: Load release branches only when the repo uses them (ESP-176)

## Goal
`release` reads the Jira, version and docs-version instructions only when the repo's config uses them, and `skills/release/SKILL.md` drops under 10 KB.

## Requirement references
- docs/specs/2026-12-19-speed-and-upkeep.md: R6, AC7 (spec status: approved)
- Jira: ESP-176 (parent ESP-27; blockers ESP-174 and ESP-175 merged)
- AGENTS.md audit rule F11

## Pre-plan checklist
- (a) New validation rules and format checks: the new check is a size and reference test. Searched `tests/`: only `tests/plugin-structure.test.mjs` reads the release skill (13 `read('skills', 'release', ...)` call sites, several through helpers). Assertions on moved text must read the new file.
- (b) Database or infrastructure mechanisms: n/a: a skill reading a file by `${CLAUDE_PLUGIN_ROOT}` path is already used for `templates/review-page.md` and `scripts/jira-moves.md`.
- (c) Docs and ADRs touched: searched for "`release` skill" and the moved rule labels. Pointers in `approve-plan`, `jira-moves.md`, `verify`, `gate.mjs` and `docs-only.mjs` name the `release` skill, which still holds the rules (its own folder), so they stay true and aren't edited. The plugin README's references stay true. `docs/ARCHITECTURE.md` and `docs/architecture.html` are ESP-182. ADR-0002..0005 still apply.

## Design
- Three files, each read only when the base-branch `.claude/engineering.json` uses it (F11):
  - `skills/release/jira.md` when `tickets.tracker` is `"jira"`: the `testingComplete` move and the `release-jira` step.
  - `skills/release/version-bump.md` when `git.versionFiles` is listed: the semver bump.
  - `skills/release/docs-version.md` when `docVersions` is listed: the docs-set version.
- Those three are about 3.8 KB. To get under 10 KB (D1), step 4, the review rules, also moves to `skills/release/review-round.md`, read before any reviewer is spawned. It has no config key.
- D2: the moved "spawn exactly the agents" line gains "for the full round".
- When the config can't be read or parsed, the skill reads all three.
- Moved text keeps its wording, except cross-references that would point into another file (such as "step 6 above" and "section 1"), which name the file, and the D2 line. No rule changes.
- `release-steps` is unchanged.

## Acceptance criteria
- AC1: `skills/release/SKILL.md` is under 10,240 bytes, counted with LF line endings, and a test fails when it isn't (spec AC7).
- Evidence: gate tree 3aa01b875d6bf228d0705ac1d1fb86eef8ad0b32 (`Rerun after full gate at tree 50a6b47f142bda1fe8c415c3f8f6b6aff548bda4 (2026-12-20T03:23:39Z): 3 files changed since.`): test "should keep the release skill under 10 KB, counted with LF line endings" passed; `wc -c` gives 6,430 bytes (shown, 2026-12-20T03:26Z)
- AC2: A test shows the skill references each moved config section on the line that names its config key: `tickets.tracker`, `git.versionFiles`, `docVersions` (spec AC7).
- Evidence: gate tree 3aa01b875d6bf228d0705ac1d1fb86eef8ad0b32 (`Rerun after full gate at tree 50a6b47f142bda1fe8c415c3f8f6b6aff548bda4 (2026-12-20T03:23:39Z): 3 files changed since.`): tests "should name jira.md / version-bump.md / docs-version.md on the line of the config key that needs it" passed (shown, 2026-12-20T03:26Z)
- AC3: Every sentence removed from `SKILL.md` is in one of the new files. A comparison of the old skill against the new files lists only pointer lines, headings, reworded cross-references and the D2 wording as differences.
- Evidence: gate tree 3aa01b875d6bf228d0705ac1d1fb86eef8ad0b32 (`Rerun after full gate at tree 50a6b47f142bda1fe8c415c3f8f6b6aff548bda4 (2026-12-20T03:23:39Z): 3 files changed since.`): line comparison of origin/develop SKILL.md against skills/release/*.md (indent and list markers ignored) leaves 9 lines: the step 4 heading, "Which reviewers" (D2), reworded cross-references (Final evidence check, testingComplete, bump steps 6 and 8, docs-version steps 3 and 4) and the reworded jira.md "Otherwise" bullet (Change log) (shown, 2026-12-20T03:26Z)
- AC4: `npm test` passes, and existing assertions change only in which file they read.
- Evidence: gate tree 3aa01b875d6bf228d0705ac1d1fb86eef8ad0b32 (`Rerun after full gate at tree 50a6b47f142bda1fe8c415c3f8f6b6aff548bda4 (2026-12-20T03:23:39Z): 3 files changed since.`): `npm test` exit 0 (2534 passed, 0 failed, 2 skipped); assertion changes beyond the file read are in the Change log (accepted by Francis) (shown, 2026-12-20T03:26Z)

## Tasks
- [x] T1: Branch `feat/esp-176-release-branches` from `origin/develop` (covers AC1-AC4; ESP-176)
- [x] T2: Write the size and reference tests (covers AC1, AC2; ESP-176)
- [x] T3: Move the sections and point the existing assertions at them (covers AC1-AC4; ESP-176)
- [x] T4: Add one line under R6 in the spec: the review rules also move, to reach the size target, and have no config key (covers AC1, AC2; ESP-176)

## Files
- `plugins/usiatech-engineering/skills/release/SKILL.md`
- `plugins/usiatech-engineering/skills/release/review-round.md`
- `plugins/usiatech-engineering/skills/release/jira.md`
- `plugins/usiatech-engineering/skills/release/version-bump.md`
- `plugins/usiatech-engineering/skills/release/docs-version.md`
- `plugins/usiatech-engineering/tests/plugin-structure.test.mjs`
- `docs/specs/2026-12-19-speed-and-upkeep.md`

## Commands and actions
- `git switch -c feat/esp-176-release-branches origin/develop`

## Out of scope
- `release-steps`, `verify` and any script behaviour.
- `docs/ARCHITECTURE.md` and `docs/architecture.html` (ESP-182).
- Version bump and changelog row (release step).

## Approved
- By: Francis · Date: 2026-12-19
- Route: large (more than 5 production files; the spec and ticket already exist)
- Pre-flight: opus, full

## Change log
- 2026-12-19: pre-flight flags fixed in the draft: pointer edits dropped, D2 line allowed in AC3, spec note added as T4, cross-references reworded.
- 2026-12-19: Francis approved the plan with D1 (the review rules move too, with a note in the spec) and D2 (wording fix).
- 2026-12-19 (build, not yet approved by Francis): AC4 says existing assertions change only in the file they read. Two order checks (version bump steps, `testingComplete` position) span two files now, so they were reworded to check the pointer in `SKILL.md` and the step in the new file.
- 2026-12-19: Francis accepted the AC4 departure above (said "commit" after being told that accepts it).
- 2026-12-19: Francis accepted the release-review fixes: restore the docs-before-promotion order check, reword the dangling line in jira.md, and remove an added ordering clause from SKILL.md. The docs-set test and the review-page loop now also differ by more than the file read (AC4).

## Final status
- Shipped. Branch: `feat/esp-176-release-branches`.
- AC1: shown. AC2: shown. AC3: shown. AC4: shown, with the accepted departures in the Change log. Final gate tree `3aa01b875d6bf228d0705ac1d1fb86eef8ad0b32`, 2026-12-20T03:26:20Z.
- 2026-12-19: after the PR opened, Windows CI failed three new tests on CRLF checkouts; fixed in the test (split on \r?\n), with a governance-only re-review.
