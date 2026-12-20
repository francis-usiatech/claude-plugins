# Plan: ESP-173 version test, changelog and guard page

## Goal
Make any version mismatch fail the tests, and shorten the plugin README by moving its version history and guard rules into their own files.

## Requirement references
- docs/specs/2026-12-19-speed-and-upkeep.md (approved): R1, R2
- ESP-173

## Pre-plan checklist
- (a) New validation: a usage-band version test. Searched tests/ for readers of the plugin README and version strings: plugin-structure.test.mjs (lines 76-117, 380-605, 717-762, 1234). docs-only.test.mjs uses its own fixture config.
- (b) n/a: no database or infrastructure mechanism.
- (c) Docs and ADRs: the plugin README, root README (read by the version test, not edited), docs/specs/2026-12-19-speed-and-upkeep.md. git.changelogFile is read by next-version.mjs (from the base branch) and docs-only.mjs. No ADR changes.

## Acceptance criteria
- AC1 (R1): changing any one version string of any plugin listed in marketplace.json (plugin.json, marketplace.json, root README row, or the engineering CHANGELOG row) makes `npm test` fail.
- Evidence: main-thread run: each of 7 version strings changed one at a time made `node --test plugins/usiatech-engineering/tests/plugin-structure.test.mjs` fail (eng plugin.json, marketplace, root README, CHANGELOG row; band plugin.json, marketplace, root README), files restored. This run: `npm test` passed (2468 pass, 0 fail, 2 skipped), including "should keep every plugin's version strings in step (ESP-173)". Rerun after full gate at tree 8832374702c8024dba5a247e81d99aefb2f00545 (2026-12-20T00:14:38Z): 2 files changed since. Gate tree: b34d506ac5f171fff9ecadaf5591cd26d537e1a4 (shown, 2026-12-20T00:23Z)
- AC2 (R2): the plugin README has no version table; `git.changelogFile` is `plugins/usiatech-engineering/CHANGELOG.md`; every one of the version rows is there unchanged; the version test reads it, so a version bump writes its row there.
- Evidence: `git.changelogFile` is the CHANGELOG.md path; comparison with HEAD: 57 of 57 version rows unchanged in CHANGELOG.md, none left in README.md; "should record the current version in the changelog the release settings name (ESP-173)" passed in this run. Rerun after full gate at tree 8832374702c8024dba5a247e81d99aefb2f00545 (2026-12-20T00:14:38Z): 2 files changed since. Gate tree: b34d506ac5f171fff9ecadaf5591cd26d537e1a4 (shown, 2026-12-20T00:23Z)
- AC3 (R2): the "Governance model" section is in `plugins/usiatech-engineering/GUARD.md`, linked from the README, with no line lost.
- Evidence: GUARD.md has "## Governance model (layered)"; README.md links GUARD.md; line comparison of HEAD README with README.md + GUARD.md + CHANGELOG.md: the only missing originals are the replaced "Semver. Record changes below." line and four table rows (Hook, decisions, planning, governance) whose only change is "below" becoming a GUARD.md link. Rerun after full gate at tree 8832374702c8024dba5a247e81d99aefb2f00545 (2026-12-20T00:14:38Z): 2 files changed since. Gate tree: b34d506ac5f171fff9ecadaf5591cd26d537e1a4 (shown, 2026-12-20T00:23Z)

## Tasks
- [x] ESP-173 Failing test for the usage-band versions, then the test passing (AC1)
- [x] ESP-173 Move the version table to CHANGELOG.md, point git.changelogFile at it, update tests (AC2)
- [x] ESP-173 Move the guard section to GUARD.md, fix links and tests (AC3)
- [x] ESP-173 Verify, review, commit and open the PR

## Files
- `plugins/usiatech-engineering/README.md`
- `README.md`
- `plugins/usiatech-engineering/CHANGELOG.md`
- `plugins/usiatech-engineering/GUARD.md`
- `plugins/usiatech-engineering/tests/plugin-structure.test.mjs`
- `.claude/engineering.json`
- `docs/specs/2026-12-19-speed-and-upkeep.md`

## Commands and actions
- Branch `feat/esp-173-changelog-and-version-test` off develop; commit, push and open a PR. No merge.

## Out of scope
- Version bump, the architecture documents (ESP-182), any change to guard code or to the wording of the moved text beyond links.

## Approved
Francis, 2026-12-19. Route: large (ticket of an approved spec). Pre-flight: opus, full (FLAG).

## Change log
- 2026-12-19: Approved. Accepted that README and GUARD.md edits alone count as docs-only (CI still runs the tests). Allowed the git.changelogFile edit in .claude/engineering.json.
- 2026-12-19: Added README.md to Files (user decision on the stage-1 FLAG): line 64 pointed at the moved version table.

## Final status
Shipped. Branch `feat/esp-173-changelog-and-version-test`. AC1, AC2 and AC3 shown (gate tree b34d506ac5f171fff9ecadaf5591cd26d537e1a4).
Deviations: README.md added to Files (see Change log). Three cross-references in the plugin README became links to GUARD.md beyond the two found by verify.
Accepted: an edit to only the plugin README or GUARD.md counts as docs-only; CI still runs the tests.
