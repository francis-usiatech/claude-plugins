# Plan: Run the reviewers once, when the branch is ready

Status: shipped. Branch: `feat/review-once-when-ready`. Both ACs shown at gate tree `fcc6d1a21d1d`. Deviation: a security-reviewer FAIL widened the narrow exception, recorded in the Change log.

## Goal
Make the `release` skill run one review round per PR, when the branch is ready, with no routine re-review of later fixes, for everyone who uses the plugin.

## Requirement references
- User instructions, 2026-12-20 and 2026-12-21: "run the reviewers only once when the branch is ready"; "make this the rule when using the plugin, for everyone"; "One full round per PR is still good. Then once all fixes are done (if nits found, etc), i.e. when the branch is ready."
- ESP-159 (gate and review round run together), unchanged.

## Pre-plan checklist
- (a) New validation rules and format checks: n/a: no validation rule or format check is added.
- (b) Database or infrastructure mechanisms the design relies on: n/a: instruction text and one test only.
- (c) Docs and ADRs touched: `plugins/usiatech-engineering/README.md`, `docs/ARCHITECTURE.md` (review diagram), found by searching for "re-review" and "governance-only".

## Acceptance criteria
- AC1: `review-round.md` "One round per PR" says the round runs once, when the branch is ready, with no reviewer while building and no re-review of fixes, except one re-review on the fix diff only for a security-finding fix, a file outside the plan, or a risky file (the narrow exception). Command: `node --test plugins/usiatech-engineering/tests/plugin-structure.test.mjs` passes.
  - Evidence: review-round.md "One round per PR" rewritten (once, when ready, no reviewer while building, narrow governance-reviewer exception); plugin-structure.test.mjs asserts it, 182 pass in the structure file, (re-run this gate: 182 pass, 0 fail) and `npm test` passes in the gate run. Gate tree: fcc6d1a21d1d730fb8988a410f0e4355e0f3b50d (shown, 2026-12-22T04:37Z)
- AC2: No file in the plugin or `docs/ARCHITECTURE.md` still describes the governance-only re-review of every fix. Command: the full gate passes.
  - Evidence: grep for "governance-only" and "fix re-review" finds none in plugins/ or docs/ARCHITECTURE.md outside CHANGELOG history and the new narrow-exception wording; re-run this gate: the only hit outside CHANGELOG is an unrelated comment in governance-policy.test.mjs:616. Full gate PASS, Gate tree: fcc6d1a21d1d730fb8988a410f0e4355e0f3b50d (shown, 2026-12-22T04:37Z)

## Tasks
- [x] T1: Rewrite the "One round per PR" rule (covers AC1)
- [x] T2: Update `SKILL.md`, README and the ARCHITECTURE diagram to match (covers AC2)
- [x] T3: Update `plugin-structure.test.mjs` (covers AC1, AC2)
- [x] T4: Commit and open the PR (covers AC1, AC2)

## Files
- `plugins/usiatech-engineering/skills/release/review-round.md`
- `plugins/usiatech-engineering/skills/release/SKILL.md`
- `plugins/usiatech-engineering/README.md`
- `docs/ARCHITECTURE.md`
- `plugins/usiatech-engineering/tests/plugin-structure.test.mjs`

## Commands and actions
- None.

## Out of scope
- `CHANGELOG.md` and version bump (done at release).
- Changing `select-reviewers.mjs` or which reviewers run.

## Approved
- By: Francis · Date: 2026-12-21
- Route: small (cites the user's instructions, 5 files or fewer, no new skill or interface)
- Pre-flight: skipped, because the user asked for reviewers to run only once, when the branch is ready

## Change log
- 2026-12-21: stage-1 governance FLAGs decided by Francis: "ready" does not include the gate; keep a narrow re-review for risky files; write this plan.
- 2026-12-21: stage-2 `security-reviewer` FAIL. Francis decided to fix all four findings: the narrow re-review now also covers a fix to a `security-reviewer` finding, a file outside the Files list, and any file under `skills/`, `agents/`, `commands/`, `hooks/`, `templates/`, `scripts/`, `output-styles/`, `.github/` or `.claude/` (Markdown too), plus `AGENTS.md`, `CLAUDE.md`, `REVIEW.md` and the rules file, and runs the reviewers `select-reviewers.mjs` lists, on the fix diff only.
