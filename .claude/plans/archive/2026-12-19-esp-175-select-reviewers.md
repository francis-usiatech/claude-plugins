# Plan: Choose reviewers from the diff (ESP-175)

## Goal
A script picks the reviewers `release` spawns from the branch diff, so `silent-failure-reviewer` runs only when error handling changes or the script can't tell. No other reviewer is dropped.

## Requirement references
- docs/specs/2026-12-19-speed-and-upkeep.md: R5, AC6 (spec status: approved)
- Jira: ESP-175 (parent ESP-27)
- AGENTS.md audit rules F6, F11, F15, F3, F4

## Pre-plan checklist
- (a) New validation rules and format checks: the new check is the error-handling detector; it validates no existing input. Searched `tests/plugin-structure.test.mjs` for assertions on the `release` skill's stage-2 wording: the `workflow-reviewer` / `.github/workflows/` and `supply-chain-reviewer` lines (about lines 373-422) are asserted and must stay true. `templates/engineering.json` `reviewers` is asserted (default four, governance first) and is unchanged. The `gate*.test.mjs` suites cover the helpers being moved.
- (b) Database or infrastructure mechanisms: n/a: only local git commands, the same ones the gate already uses.
- (c) Docs and ADRs touched: searched docs/ and README files for "silent-failure" and "reviewers". Plugin `README.md` (release row, `reviewers` row) is updated here. `docs/ARCHITECTURE.md`, `docs/architecture.html` and `docs/roadmap.md` also mention it; the first two are ESP-182 (R14). ADR-0002..0005 still apply; none is changed.

## Design
- New `scripts/select-reviewers.mjs`, run from the repo root. It prints `{stage1, stage2, skipped: [{agent, reason}], warnings}`.
- The configured list is `reviewers` from the base-branch `.claude/engineering.json` (`origin/<base>`, else `<base>`), else the default four. It is trusted only when the diff covers the whole branch; otherwise the default, `develop` and working-copy reviewers are all added.
- `governance-reviewer`, `convention-reviewer`, `security-reviewer` and every repo-added name are always kept when the list names them; the script never adds a reviewer the repo's list left out, apart from the two conditional ones.
- `workflow-reviewer` is added when the diff touches `.github/workflows/`; `supply-chain-reviewer` when it touches a `package.json` or lockfile. The script applies these rules; the skill keeps one sentence naming the conditions, so the existing structure tests stay true.
- `silent-failure-reviewer`, when configured, is skipped only when every changed file is known to be free of error-handling changes. Any doubt keeps it: git fails, a binary or unreadable file, or a file type the script doesn't know (including skills, agents and other instruction Markdown).
- The diff is the merge-base of HEAD and the base branch against the working tree, plus untracked files, read with `-z` and `core.quotePath=false`.
- Error handling (D1, broad): checked on each changed file as a whole, before and after. It counts `try`, `catch`, `finally`, `throw`, `reject`, `.then(`, `await`, `allSettled`, `'error'` handlers, exit codes; any `??`; `||` with a literal or constant default; `async`; `void call()`; `.status`, `.ok`; shell `|| true`, `2>/dev/null`, `set +e`; `continue-on-error`; Python `except` and `raise`. Optional chaining (`?.`) doesn't count.
- Invalid base-branch config (D2): use the working-copy `reviewers` list plus the default four and the conditional reviewers, keep `silent-failure-reviewer`, and report the error.
- The base-resolving and changed-file helpers move from `gate.mjs` to `skills/verify/changed-files.mjs`; the gate imports them and behaves the same. The moved git calls also pass `core.quotePath=false` (F6).

## Acceptance criteria
- AC1: `node --test tests/select-reviewers.test.mjs` passes four cases in a temp repo: error handling added, removed, absent, and an unreadable diff. Only "absent" drops `silent-failure-reviewer` (spec AC6).
- Evidence: `tests/select-reviewers.test.mjs`, describe "silent-failure-reviewer (AC6)": the group passed in this run's `npm test` (2529 pass, 0 fail, 2 skipped), and its added, removed, absent and unreadable-diff cases assert that only absent skips it. Rerun after full gate at tree 658c94d05e2d8b95474534d8d62dc1c4fd30192b (2026-12-20T02:29:22Z): 6 files changed since. Gate tree: 15f91f11bf961e1bc7fbda0b1ee64cf430dc81cc (shown, 2026-12-20T02:51Z)
- AC2: The same tests show `governance-reviewer`, `convention-reviewer`, `security-reviewer` and a repo-added reviewer are selected in all four cases. With an invalid base-branch config, the working-copy list and the default four are selected, `silent-failure-reviewer` is kept and the error is reported.
- Evidence: same file: `silent()` asserts governance, convention, security and `tenancy-auditor` in the four AC6 cases; the invalid-config cases use a working-copy list holding only `tenancy-auditor`, so the default four are proven added, and both "should fall back and report when the base-branch config is ..." cases passed. The "can't remove reviewers" group passed too. Rerun after full gate at tree 658c94d05e2d8b95474534d8d62dc1c4fd30192b (2026-12-20T02:29:22Z): 6 files changed since. Gate tree: 15f91f11bf961e1bc7fbda0b1ee64cf430dc81cc (shown, 2026-12-20T02:51Z)
- AC3: A diff touching `.github/workflows/` selects `workflow-reviewer`, one touching a lockfile selects `supply-chain-reviewer`, and a diff touching neither selects neither.
- Evidence: "should add workflow-reviewer and supply-chain-reviewer only for their files" passed. Rerun after full gate at tree 658c94d05e2d8b95474534d8d62dc1c4fd30192b (2026-12-20T02:29:22Z): 6 files changed since. Gate tree: 15f91f11bf961e1bc7fbda0b1ee64cf430dc81cc (shown, 2026-12-20T02:51Z)
- AC4: `skills/release/SKILL.md` step 4 takes the reviewer list from `select-reviewers.mjs` and says what to do when it fails; a structure test asserts both.
- Evidence: `tests/plugin-structure.test.mjs` "should take the release reviewers from select-reviewers.mjs and say what to do when it fails (ESP-175)" passed; it asserts the script path and the failure sentence. Rerun after full gate at tree 658c94d05e2d8b95474534d8d62dc1c4fd30192b (2026-12-20T02:29:22Z): 6 files changed since. Gate tree: 15f91f11bf961e1bc7fbda0b1ee64cf430dc81cc (shown, 2026-12-20T02:51Z)
- AC5: `npm test` passes, with no existing gate test changed.
- Evidence: gate step `tests` (`npm test`) exit 0; `git diff --name-status d6da97d` plus untracked files shows the only existing test file changed is `plugin-structure.test.mjs`, no gate*, run-verify or verify-select test. Rerun after full gate at tree 658c94d05e2d8b95474534d8d62dc1c4fd30192b (2026-12-20T02:29:22Z): 6 files changed since. Gate tree: 15f91f11bf961e1bc7fbda0b1ee64cf430dc81cc (shown, 2026-12-20T02:51Z)

## Tasks
- [x] T1: Branch `feat/esp-175-select-reviewers` from `origin/develop` (covers AC1-AC5; ESP-175)
- [x] T2: Move the base and changed-file helpers to `changed-files.mjs` (covers AC5; ESP-175)
- [x] T3: Write failing selector tests, then `select-reviewers.mjs` (covers AC1-AC3; ESP-175)
- [x] T4: Point `release` step 4 at the script; update the structure test and plugin README (covers AC4; ESP-175)

## Files
- `plugins/usiatech-engineering/scripts/select-reviewers.mjs`
- `plugins/usiatech-engineering/skills/verify/changed-files.mjs`
- `plugins/usiatech-engineering/skills/verify/gate.mjs`
- `plugins/usiatech-engineering/skills/release/SKILL.md`
- `plugins/usiatech-engineering/tests/select-reviewers.test.mjs`
- `plugins/usiatech-engineering/tests/plugin-structure.test.mjs`
- `plugins/usiatech-engineering/README.md`
- `docs/specs/2026-12-19-speed-and-upkeep.md`

## Commands and actions
- `git switch -c feat/esp-175-select-reviewers origin/develop`

## Out of scope
- The docs-only rule, reviewer models, the one-round and re-review rules.
- Any guard decision, `docs/ARCHITECTURE.md` and `docs/architecture.html` (ESP-182).
- Version bump and changelog row (release step).
- Shrinking the release skill (ESP-176).

## Approved
- By: Francis · Date: 2026-12-19
- Route: large (adds a new module; the spec and ticket already exist)
- Pre-flight: opus, full

## Change log
- 2026-12-19: review round three: an untrusted list now also reads `main` and the repo's declared base, so a repo without develop keeps its added reviewers. This fix touches no gate or rules file, so it gets a governance-only re-review.
- 2026-12-19: review round two: the list is trusted only when the working copy's base is the one develop (or the remote default branch) declares; fixed F15 (`isAncestor` export), F6 (`ls-tree -z` position), an unreported bad `git.baseBranch` and unescaped error output.
- 2026-12-19: stage-2 review failed (convention, silent-failure, security). Fixed without a design change: the branch could name its own base and remove reviewers; a missing local base trusted the working copy; symlinks were read; warnings weren't made printable. `coversBranch` moved to `changed-files.mjs`.
- 2026-12-19: Francis changed D1: scan the whole file, old and new (replaces the 10-line window), and add the patterns above, without `?.`. The reviewer is now skipped less often than R5's wording requires.
- 2026-12-19: release review, Francis accepted: add `core.quotePath=false` to the selector's content diff (governance FLAG, F6), and tighten the invalid-config test so it proves the default four are added.
- 2026-12-19: pre-flight FLAG settled by SD-1 (wording only): the skill keeps one sentence naming the workflow and supply-chain conditions.
- 2026-12-19: Francis approved the plan with D1 (broad error-handling detection) and D2 (fallback list on an invalid config).

## Final status
- Shipped. Branch: `feat/esp-175-select-reviewers`.
- AC1: shown. AC2: shown. AC3: shown. AC4: shown. AC5: shown. Final gate tree `15f91f11bf961e1bc7fbda0b1ee64cf430dc81cc`, 2026-12-20T02:51:27Z.
- Deviations from the approved plan are dated in the Change log. `docs/specs/2026-12-19-speed-and-upkeep.md` was listed in Files and needed no change.
